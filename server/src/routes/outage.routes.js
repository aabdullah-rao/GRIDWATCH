import express from 'express';
import db from '../config/data-source.js';
import authenticate from '../middleware/auth.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { isValidId } from '../utils/id.js';
import { authorizeRegistration, ownerOverview } from '../services/outage-authorization.service.js';
import { createOutageController, getOutageController, listOutagesController }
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
const reads = new Set(['list', 'detail', 'statusHistory', 'assignmentHistory']);

// Coarse checks only. Never use this chain in place of a record policy.
export function outageGuards(operation) {
  const keys = operation === 'assignmentHistory' ? ['outages.read', 'assignments.read'] : [gates.get(operation)];
  if (!keys[0]) throw new TypeError('Unsupported outage operation.');
  return [
    (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); },
    ...(reads.has(operation) ? [] : [trustedRequest]),
    authenticate, ...keys.map(key => requirePermission(key)),
  ];
}

// Intentionally unmounted. Supply only approved policies and a transactional audit writer.
export function createOutageRouter({ visibleIds, writeAudit, dataSource = db } = {}) {
  const router = express.Router();
  if (typeof writeAudit === 'function') {
    const persist = createPersistOutage(authorizeRegistration, dataSource, writeAudit);
    router.post('/', ...outageGuards('register'), express.json({ limit: '16kb' }), createOutageController(persist));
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
  return router;
}
