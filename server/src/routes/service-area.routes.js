import express, { Router } from 'express';
import authenticate from '../middleware/auth.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { listAreas, getArea, createArea, updateArea } from '../controllers/service-area.controller.js';

const router = Router();

const json = express.json({ limit: '16kb' });
const read = requirePermission('service_areas.read');
const archive = requirePermission('service_areas.archive');

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

function checkArchive(req, res, next) {
  if (Object.hasOwn(req.body ?? {}, 'is_active')) return archive(req, res, next);
  next();
}

router.get('/', authenticate, read, listAreas);
router.get('/:id', authenticate, read, getArea);
router.post('/', trustedRequest, authenticate, requirePermission('service_areas.create'),
  json, createArea);
router.patch('/:id', trustedRequest, authenticate, requirePermission('service_areas.update'),
  json, checkArchive, updateArea);

export default router;
