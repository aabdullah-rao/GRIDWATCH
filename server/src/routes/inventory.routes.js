import express, { Router } from 'express';
import authenticate from '../middleware/auth.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { inventory, moveStock } from '../services/inventory.service.js';

const router = Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
}, authenticate, requirePermission('inventory.read'));

router.get('/', async (req, res) => {
  res.json({ success: true, message: 'Inventory retrieved.', data: await inventory(req.user, req.query) });
});

for (const action of ['register', 'replenish', 'consume']) {
  router.post('/' + action, trustedRequest, requirePermission('inventory.' + action),
    express.json({ limit: '8kb' }), async (req, res) => {
      const data = await moveStock(req.user, action, req.body);
      res.status(201).json({ success: true, message: 'Inventory recorded.', data });
    });
}

export default router;
