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
import { authorizeRegistration, ownerOverview } from '../services/outage-authorization.service.js';
import { createOutageController, getOutageController, listOutagesController, getOutageStatusHistoryController }
  from '../modules/outages/controllers/outage.controller.js';
import { createPersistOutage } from '../modules/outages/persistence/outage-registration.js';
import { createReadDetail, createReadList } from '../modules/outages/persistence/outage-list.js';

const gates = new Map([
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

// Intentionally unmounted. Supply only approved policies and a transactional audit writer.
export function createOutageRouter({ visibleIds, disclosure, writeAudit, dataSource = db } = {}) {
  const router = express.Router();
  if (env.AUDIT_REQUIRED || typeof writeAudit === 'function') {
    const persist = createPersistOutage(authorizeRegistration, dataSource, async (manager, event) => {
      const audit = env.AUDIT_REQUIRED ? persistAudit : writeAudit;
      if (typeof audit !== 'function') throw new Error('Audit writer unavailable.');
      return audit(manager, event);
    });
    router.post('/', ...outageGuards('register'), outageJson, createOutageController(persist));
  }
  if (typeof visibleIds === 'function') {
    router.get('/', ...outageGuards('list'), (req, res, next) => {
      const { authorizeList, resolveOutageIds } = ownerOverview(req.user, visibleIds);
      const readList = createReadList(resolveOutageIds, dataSource);
      return listOutagesController({ authorizeList, readList })(req, res, next);
    });
    router.get('/:outageId', ...outageGuards('detail'), (req, res, next) => {
      const { outageId } = req.params;
      if (!isValidId(outageId)) {
        return res.status(400).json({ success: false, message: 'Invalid outage identifier.', data: null });
      }
      const { authorizeDetail, resolveOutageIds } = ownerOverview(req.user, visibleIds, outageId);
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
  return router;
}
