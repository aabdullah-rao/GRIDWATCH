import { mountRestoration } from './restoration.routes.js';
import { grants as restorationGrants } from '../services/restoration.service.js';
import { mountFieldWork } from './field-work.routes.js';
import { mountAssignments } from './crew-assignment.routes.js';
import { workflow as workflowAdapters } from '../services/outage-workflow.service.js';
import {
  updateOutageStatusController, classifyOutageController, updateOutagePrioritySeverityController,
  associateAffectedResourceController,
} from '../modules/outages/controllers/outage.controller.js';
import { historyAccess } from '../services/outage-history.service.js';
import { getCrewAssignmentHistoryController } from '../modules/outages/controllers/crew-assignment.controller.js';
import { getDiagnosisHistoryController } from '../modules/outages/controllers/diagnosis.controller.js';
import { outageJson } from '../middleware/outage-json.middleware.js';
import { writeAudit as persistAudit } from '../services/audit.service.js';
import env from '../config/env.js';
import express from 'express';
import db from '../config/data-source.js';
import authenticate from '../middleware/auth.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { isValidId } from '../utils/id.js';
import { authorizeRegistration, directoryAccess, OutageScopeRequired } from '../services/outage-authorization.service.js';
import { createOutageController, getOutageController, listOutagesController, getOutageStatusHistoryController }
  from '../modules/outages/controllers/outage.controller.js';
import { createPersistOutage } from '../modules/outages/persistence/outage-registration.js';
import { createReadDetail, createReadList } from '../modules/outages/persistence/outage-list.js';

const gates = new Map([
  ...Object.entries(restorationGrants).map(([action, key]) => ['restoration-' + action, key]),
  ['queue', 'outages.assign_crew'], ['withdraw', 'assignments.withdraw'],
  ['register', 'outages.create'], ['submitReport', 'outages.submit_report'],
  ['list', 'outages.read'], ['detail', 'outages.read'], ['statusHistory', 'outages.read'],
  ['classify', 'outages.classify'], ['assessment', 'outages.update_priority_severity'],
  ['associate', 'outages.associate_affected_resources'], ['assign', 'outages.assign_crew'],
  ['reassign', 'outages.assign_crew'], ['accept', 'assignments.accept'], ['reject', 'assignments.reject'],
  ['diagnose', 'outages.diagnose'], ['repair', 'outages.repair'],
]);
const reads = new Set(['list', 'detail', 'statusHistory', 'assignmentHistory', 'diagnosisHistory']);

// Coarse checks only. Never use this chain in place of a record policy.
export function outageGuards(operation) {
  const keys = ['assignmentHistory', 'diagnosisHistory'].includes(operation)
    ? ['outages.read', 'assignments.read'] : [gates.get(operation)];
  if (!keys[0]) throw new TypeError('Unsupported outage operation.');
  return [
    (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); },
    ...(reads.has(operation) ? [] : [trustedRequest]),
    authenticate, ...keys.map(key => requirePermission(key)),
  ];
}

// Supply only approved policies and a transactional audit writer.
export function createOutageRouter({ visibleIds, disclosure, writeAudit, workflow = false, dataSource = db } = {}) {
  const auditWriter = env.AUDIT_REQUIRED ? persistAudit : writeAudit;
  const router = express.Router();
  if (typeof auditWriter === 'function') {
    if (workflow) {
      mountWorkflow(router, dataSource, auditWriter);
      mountRestoration(router, outageGuards, dataSource, auditWriter);
      mountFieldWork(router, outageGuards, dataSource, auditWriter);
      mountAssignments(router, outageGuards, dataSource, auditWriter);
    }
    const persist = createPersistOutage(authorizeRegistration, dataSource, auditWriter);
    router.post('/', ...outageGuards('register'), outageJson, createOutageController(persist));
  }
  if (typeof visibleIds === 'function') {
    router.get('/', ...outageGuards('list'), (req, res, next) => {
      const { authorizeList, resolveOutageIds } = directoryAccess(req.user, visibleIds);
      const readList = createReadList(resolveOutageIds, dataSource);
      return listOutagesController({ authorizeList, readList })(req, res, next);
    });
    router.get('/:outageId', ...outageGuards('detail'), (req, res, next) => {
      const { outageId } = req.params;
      if (!isValidId(outageId)) {
        return res.status(400).json({ success: false, message: 'Invalid outage identifier.', data: null });
      }
      const { authorizeDetail, resolveOutageIds } = directoryAccess(req.user, visibleIds, outageId);
      const readDetail = createReadDetail(resolveOutageIds, dataSource);
      return getOutageController({ authorizeDetail, readDetail })(req, res, next);
    });
  }
  const histories = [
    ['statusHistory', 'status-history', '/:outageId/status-history', getOutageStatusHistoryController, 'History'],
    ['assignmentHistory', 'assignment-history', '/:outageId/crew-assignments/history',
      getCrewAssignmentHistoryController, 'AssignmentHistory'],
    ['diagnosisHistory', 'diagnosis-history', '/:outageId/crew-assignments/:assignmentId/diagnoses',
      getDiagnosisHistoryController, 'DiagnosisHistory'],
  ];
  for (const [operation, section, path, controller, suffix] of histories) {
    const policy = disclosure?.[section];
    if (typeof policy !== 'function') continue;
    router.get(path, ...outageGuards(operation), (req, res, next) => {
      if (!Object.values(req.params).every(isValidId)) {
        return res.status(400).json({ success: false, message: 'Invalid identifier.', data: null });
      }
      const { authorize, read } = historyAccess(req.user, section, req.params, policy, dataSource);
      return controller({ ['authorize' + suffix]: authorize, ['read' + suffix]: read })(req, res, next);
    });
  }
  router.use((error, req, res, next) => {
    if (!(error instanceof OutageScopeRequired)) return next(error);
    res.status(403).json({ success: false, code: 'OUTAGE_SCOPE_REQUIRED',
      message: 'No outage IDs are assigned to your account.', data: null });
  });
  return router;
}

function mountWorkflow(router, db, audit) {
  router.get('/:outageId/workflow', ...outageGuards('detail'), async (req, res) => {
    const adapter = workflowAdapters(req.user, req.params.outageId, 'options', null, db, audit);
    res.json({ success: true, message: 'Workflow retrieved.', data: await adapter.options() });
  });
  function action(operation, controller, fields) {
    return (req, res, next) => {
      const body = req.body;
      const expected = req.get('If-Match');
      if (!/^"[1-9][0-9]{0,9}"$/.test(expected) || Object.keys(req.query).length ||
          !body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).some(key => !fields.includes(key)) ||
          (typeof body.reason === 'string' && body.reason.includes('\0'))) {
        return res.status(400).json({ success: false, message: 'Invalid request or revision.', data: null });
      }
      const step = operation === 'status'
        ? (req.user.role.role_name === 'Dispatcher' ? 'review' : 'submitReport') : operation;
      const adapter = workflowAdapters(req.user, req.params.outageId, step, expected, db, audit);
      return controller(adapter)(req, res, next);
    };
  }
  router.patch('/:outageId/status', ...outageGuards('detail'), trustedRequest,
    (req, res, next) => requirePermission(req.user.role.role_name === 'Dispatcher'
      ? 'outages.classify' : 'outages.submit_report')(req, res, next),
    outageJson, action('status', updateOutageStatusController, ['to_status', 'reason']));
  router.post('/:outageId/classification', ...outageGuards('classify'), outageJson,
    action('classify', classifyOutageController, ['reason']));
  router.patch('/:outageId/priority-severity', ...outageGuards('assessment'), outageJson,
    action('assessment', updateOutagePrioritySeverityController, ['priority', 'severity']));
  router.post('/:outageId/affected/:resource/:resourceId', ...outageGuards('associate'), outageJson,
    action('associate', associateAffectedResourceController, []));
}
