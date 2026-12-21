import express, { Router } from 'express';
import authenticate from '../middleware/auth.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { list, detail, mutate } from '../controllers/asset.controller.js';

const router = Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
}, authenticate, requirePermission('assets.read'));

const json = express.json({ limit: '32kb' });
router.get('/', list);
router.get('/:id', detail);
router.post('/', trustedRequest, requirePermission('assets.create'), json, mutate('create'));
router.patch('/:id', trustedRequest, requirePermission('assets.update'), json, mutate('update'));
router.delete('/:id', trustedRequest, requirePermission('assets.archive'), json, mutate('archive'));

export default router;
