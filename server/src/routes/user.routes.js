import { administrator, list, details, update } from '../controllers/employee.controller.js';
import express, { Router } from 'express';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import authenticate from '../middleware/auth.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { createUser } from '../controllers/user.controller.js';

const router = Router();

const noStore = (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

router.post('/', noStore, trustedRequest, authenticate,
  requirePermission('users.create'), requirePermission('users.assign_role'),
  express.json({ limit: '16kb' }), createUser);

router.get('/', noStore, authenticate, requirePermission('users.read'), administrator, list);
router.get('/:id', noStore, authenticate, requirePermission('users.read'), administrator, details);

function checkChanges(req, res, next) {
  const fields = Object.keys(req.body ?? {});
  if (fields.includes('role_name')) {
    return requirePermission('users.assign_role')(req, res, next);
  }
  next();
}

router.patch('/:id', noStore, trustedRequest, authenticate, administrator,
  requirePermission('users.read'), express.json({ limit: '16kb' }), checkChanges,
  (req, res, next) => {
    const fields = Object.keys(req.body ?? {}).filter(key => key !== 'revision');
    if (fields.length === 1 && fields[0] === 'role_name') return next();
    return requirePermission('users.update')(req, res, next);
  }, update);

export default router;
