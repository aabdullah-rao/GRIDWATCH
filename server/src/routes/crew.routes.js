import { Router } from 'express';
import authenticate from '../middleware/auth.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { details, list } from '../controllers/crew-directory.controller.js';

const router = Router();

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
}, authenticate, requirePermission('crews.read'));

router.get('/', list);
router.get('/:id', details);

export default router;
