import express, { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import env from '../config/env.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import authenticate from '../middleware/auth.middleware.js';
import { login, me, logout } from '../controllers/auth.controller.js';

const router = Router();
const limit = rateLimit({
  windowMs: env.LOGIN_WINDOW_SECONDS * 1000,
  limit: env.LOGIN_RATE_LIMIT,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  // Express uses the socket address unless a verified proxy is configured.
  validate: { xForwardedForHeader: false, forwardedHeader: false },
  message: { success: false, message: 'Too many login attempts.', data: null },
});

router.post('/login', trustedRequest, limit, express.json({ limit: '16kb' }), login);

router.get('/me', authenticate, me);
router.post('/logout', trustedRequest, express.json({ limit: '16kb' }), logout);

export default router;
