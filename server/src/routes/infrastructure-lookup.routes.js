import { Router } from 'express';
import authenticate from '../middleware/auth.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { lookup } from '../controllers/infrastructure-lookup.controller.js';
import { lookups } from '../services/infrastructure-lookup.service.js';

const router = Router();
const readAreas = requirePermission('service_areas.read');
const readAssets = requirePermission('assets.read');

function noStore(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

router.get('/zones/lookup', noStore, authenticate, readAreas, lookup(lookups.zones));
router.get('/feeders/lookup', noStore, authenticate, readAreas, lookup(lookups.feeders));
router.get('/assets/lookup', noStore, authenticate, readAssets, lookup(lookups.assets));
router.get('/asset-types/lookup', noStore, authenticate, readAssets, lookup(lookups.assetTypes));

export default router;
