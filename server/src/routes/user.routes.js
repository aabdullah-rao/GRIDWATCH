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

export default router;
