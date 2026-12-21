import { requirePermission } from '../middleware/permission.middleware.js';
import { outageJson } from '../middleware/outage-json.middleware.js';
import { isValidId } from '../utils/id.js';
import { deny } from '../services/assignment-access.service.js';
import { submit, timeline, decide, grants } from '../services/restoration.service.js';

export function mountRestoration(router, guards, db, audit) {
  const base = '/:outageId/restorations';
  router.get(base, ...guards('assignmentHistory'), async (req, res) => {
    if (!isValidId(req.params.outageId) || Object.keys(req.query).length) deny(400);
    const data = await db.transaction('REPEATABLE READ', m => timeline(m, req.user, req.params.outageId));
    res.json({ success: true, message: 'Restoration history retrieved.', data });
  });

  const messages = { submit: 'Restoration submitted.', approve: 'Restoration approved.',
    reject: 'Returned to repair.', close: 'Outage closed and assignment completed.' };
  for (const action of Object.keys(grants)) {
    const submitting = action === 'submit';
    const path = submitting ? '/:outageId/crew-assignments/:assignmentId/restorations'
      : base + '/:submissionId/' + action;
    router.post(path, ...guards('restoration-' + action), requirePermission('outages.read'),
      requirePermission('assignments.read'), outageJson, async (req, res) => {
        const expected = req.get('If-Match');
        if (!Object.values(req.params).every(isValidId) || Object.keys(req.query).length ||
            !/^"[1-9]\d{0,9}\.[1-9]\d{0,9}"$/.test(expected) ||
            !req.body || typeof req.body !== 'object' || Array.isArray(req.body)) deny(400);
        await db.transaction(m => submitting
          ? submit(m, req.user, req.params, req.body, expected, audit)
          : decide(m, req.user, req.params, action, req.body, expected, audit));
        res.status(submitting ? 201 : 200).json({ success: true, message: messages[action], data: null });
      });
  }
}
