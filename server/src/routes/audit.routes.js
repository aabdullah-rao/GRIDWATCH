import { Router } from 'express';
import authenticate from '../middleware/auth.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { administrator } from '../controllers/employee.controller.js';
import { listAudit } from '../services/audit-history.service.js';

const router = Router();
router.get('/', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
}, authenticate, requirePermission('audit_logs.read'), administrator, async (req, res) => {
  const result = await listAudit(req.query);
  if (!result) return res.status(400).json({ success: false, message: 'Invalid audit filters.', data: null });
  res.json({ success: true, message: 'Audit history retrieved.', ...result });
});

export default router;
