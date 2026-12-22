import express, { Router } from 'express';
import authenticate from '../middleware/auth.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { isValidId } from '../utils/id.js';
import { fail, filters, validateOrder } from '../validators/work-order.validator.js';
import { listOrders, options, orderDetail, writeOrder } from '../services/work-order.service.js';

const router = Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
}, authenticate, requirePermission('work_orders.read'));

router.get('/', async (req, res) => {
  const page = await listOrders(req.user, filters(req.query));
  res.json({ success: true, message: 'Work orders retrieved.', ...page });
});
router.get('/options', async (req, res) => {
  res.json({ success: true, message: 'Scheduling options retrieved.', data: await options(req.user) });
});
router.get('/:id', async (req, res) => {
  if (!isValidId(req.params.id)) fail();
  res.json({ success: true, message: 'Work order retrieved.', data: await orderDetail(req.user, req.params.id) });
});

for (const [action, method, path, message] of [
  ['create', 'post', '/', 'Work order scheduled.'],
  ['update', 'patch', '/:id', 'Schedule updated.'],
  ['start', 'post', '/:id/start', 'Work started.'],
  ['progress', 'post', '/:id/progress', 'Progress recorded.'],
  ['complete', 'post', '/:id/complete', 'Work order completed.'],
]) {
  router[method](path, trustedRequest, requirePermission('work_orders.' + (action === 'start' ? 'progress' : action)),
    express.json({ limit: '32kb', verify(req, res, bytes) { if (!bytes.length) fail(); } }),
    async (req, res) => {
      const { id } = req.params;
      const expected = req.get('If-Match');
      if (Object.keys(req.query).length || (action !== 'create' &&
          (!isValidId(id) || !/^"[1-9]\d{0,9}"$/.test(expected)))) fail();
      const data = await writeOrder(req.user, action, id, expected, validateOrder(action, req.body));
      res.status(action === 'create' ? 201 : 200).json({ success: true, message, data });
    });
}

export default router;
