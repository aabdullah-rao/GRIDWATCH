import { fieldAdapters, fieldHistory } from '../services/field-work.service.js';
import { deny } from '../services/assignment-access.service.js';
import { hasEmptyJsonBody, outageJson } from '../middleware/outage-json.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { updateOutageStatusController } from '../modules/outages/controllers/outage.controller.js';
import {
  recordDiagnosisController, updateRootCauseController, recordRepairActivityController, getDiagnosisHistoryController,
} from '../modules/outages/controllers/diagnosis.controller.js';

export function mountFieldWork(router, guards, db, audit) {
  const base = '/:outageId/crew-assignments/:assignmentId';
  const diagnoses = base + '/diagnoses';
  const record = diagnoses + '/:diagnosisId';
  router.get(diagnoses, ...guards('diagnosisHistory'), requirePermission('outages.diagnose'),
    (req, res, next) => getDiagnosisHistoryController(fieldHistory(req.user, req.params, db))(req, res, next));

  for (const [method, path, operation, gate, controller, status] of [
    ['post', base + '/start-response', 'respond', 'diagnose', updateOutageStatusController, 'Response In Progress'],
    ['post', diagnoses, 'diagnose', 'diagnose', recordDiagnosisController],
    ['patch', record + '/root-cause', 'cause', 'diagnose', updateRootCauseController],
    ['post', record + '/start-repair', 'start', 'repair', updateOutageStatusController, 'Repair In Progress'],
    ['post', record + '/repair-activities', 'activity', 'repair', recordRepairActivityController],
  ]) {
    router[method](path, ...guards(gate), requirePermission('outages.read'), requirePermission('assignments.read'),
      outageJson, (req, res, next) => {
        const deps = fieldAdapters(req, operation, db, audit);
        if (!status) return controller(deps)(req, res, next);
        if (!hasEmptyJsonBody(req)) deny(400);
        // The route fixes the transition. Never accept a client-selected status.
        return controller(deps)({ user: req.user, params: req.params, body: { to_status: status } }, res, next);
      });
  }
}
