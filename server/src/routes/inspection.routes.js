import express, { Router } from 'express';
import authenticate from '../middleware/auth.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { isValidId } from '../utils/id.js';
import { fail } from '../validators/work-order.validator.js';
import { inspections, inspection, choices, changeInspection } from '../services/inspection.service.js';

const router = Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
}, authenticate, requirePermission('inspections.read'));

router.get('/', async (req, res) => {
  const page = await inspections(req.user, req.query);
  res.json({ success: true, message: 'Inspections retrieved.', ...page });
});
router.get('/options', requirePermission('inspections.schedule'), async (req, res) => {
  res.json({ success: true, message: 'Inspection options retrieved.', data: await choices(req.user) });
});
router.get('/:id', async (req, res) => {
  if (!isValidId(req.params.id)) fail();
  res.json({ success: true, message: 'Inspection retrieved.', data: await inspection(req.user, req.params.id) });
});

for (const [path, action, key, message] of [
  ['/', 'schedule', 'inspections.schedule', 'Inspection scheduled.'],
  ['/:id/start', 'start', 'inspections.perform', 'Inspection started.'],
  ['/:id/complete', 'complete', 'inspections.perform', 'Inspection completed.'],
  ['/:id/items/:itemId/work-order', 'corrective', 'work_orders.create', 'Corrective work order scheduled.'],
]) {
  router.post(path, trustedRequest, requirePermission(key),
    express.json({ limit: '256kb', verify(req, res, bytes) { if (!bytes.length) fail(); } }),
    async (req, res) => {
      const { id, itemId } = req.params;
      const version = req.get('If-Match');
      if (Object.keys(req.query).length || !Object.values(req.params).every(isValidId) ||
          (id && !/^"[1-9]\d{0,9}"$/.test(version))) fail();
      const data = await changeInspection(req.user, action, id, itemId, version, req.body);
      res.status(['schedule','corrective'].includes(action) ? 201 : 200).json({ success: true, message, data });
    });
}

export default router;
