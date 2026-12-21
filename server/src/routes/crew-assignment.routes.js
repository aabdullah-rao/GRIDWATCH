import { assignmentHistory, assignmentPanel, deny } from '../services/assignment-access.service.js';
import { dispatchAdapters } from '../services/crew-dispatch.service.js';
import { hasEmptyJsonBody, outageJson } from '../middleware/outage-json.middleware.js';
import {
  createCrewAssignmentController, reassignCrewController, acceptCrewAssignmentController,
  rejectCrewAssignmentController, getCrewAssignmentHistoryController,
} from '../modules/outages/controllers/crew-assignment.controller.js';

export function mountAssignments(router, guards, db, audit) {
  const base = '/:outageId/crew-assignments';
  router.get(base, ...guards('assignmentHistory'), async (req, res) => {
    const data = await db.transaction('REPEATABLE READ', m => assignmentPanel(m, req.user, req.params.outageId));
    res.json({ success: true, message: 'Assignments retrieved.', data });
  });
  router.get(base + '/history', ...guards('assignmentHistory'), (req, res, next) =>
    getCrewAssignmentHistoryController(assignmentHistory(req.user, req.params.outageId, db))(req, res, next));

  for (const [operation, suffix, controller] of [
    ['queue', '/queue'], ['assign', '', createCrewAssignmentController],
    ['reassign', '/:assignmentId/reassign', reassignCrewController],
    ['accept', '/:assignmentId/accept', acceptCrewAssignmentController],
    ['reject', '/:assignmentId/reject', rejectCrewAssignmentController],
    ['withdraw', '/:assignmentId/withdraw'],
  ]) {
    router.post(base + suffix, ...guards(operation), outageJson, async (req, res, next) => {
      const deps = dispatchAdapters(req, operation, db, audit);
      if (Object.keys(req.query).length) deny(400);
      if (operation === 'reject' || operation === 'withdraw') {
        const reason = operation === 'reject' ? req.body?.rejection_reason : req.body?.reason;
        if (typeof reason !== 'string' || !reason.trim() || reason.includes('\0') ||
            Object.keys(req.body).length !== 1) deny(400);
      }
      if (controller) return controller(deps)(req, res, next);
      const queue = operation === 'queue';
      if (queue && !hasEmptyJsonBody(req)) deny(400);
      await deps.perform(queue ? null : req.body.reason.trim());
      res.json({ success: true, message: queue ? 'Awaiting crew.' : 'Assignment withdrawn.', data: null });
    });
  }
}
