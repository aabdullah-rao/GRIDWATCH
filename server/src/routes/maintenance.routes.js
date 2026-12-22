import express, { Router } from 'express';
import authenticate from '../middleware/auth.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { isValidId } from '../utils/id.js';
import { fail } from '../validators/work-order.validator.js';
import { planInput, planFilters } from '../validators/maintenance.validator.js';
import { readPlans, changePlan, MaintenanceScopeRequired } from '../services/maintenance.service.js';

const router = Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
}, authenticate, requirePermission('maintenance_plans.read'));

router.get('/', async (req, res) => {
  res.json({ success: true, message: 'Plans retrieved.', ...await readPlans(req.user, planFilters(req.query)) });
});
router.get('/options', requirePermission('maintenance_plans.create'), async (req, res) => {
  res.json({ success: true, message: 'Assets retrieved.', ...await readPlans(req.user, null) });
});
router.get('/:id', async (req, res) => {
  if (!isValidId(req.params.id)) fail();
  res.json({ success: true, message: 'Plan retrieved.', ...await readPlans(req.user, null, req.params.id) });
});

for (const [path, action, message] of [
  ['/', 'create', 'Maintenance plan created.'],
  ['/:id', 'update', 'Plan updated.'],
  ['/:id/pause', 'pause', 'Plan paused.'],
  ['/:id/activate', 'activate', 'Plan activated.'],
  ['/:id/generate', 'generate', 'Work order generated.'],
]) {
  router[action === 'update' ? 'patch' : 'post'](path, trustedRequest,
    requirePermission(action === 'create' ? 'maintenance_plans.create' : 'maintenance_plans.update'),
    express.json({ limit: '64kb', verify(req,res,bytes) { if (!bytes.length) fail(); } }),
    async (req,res) => {
      const { id } = req.params;
      const version = req.get('If-Match');
      if (Object.keys(req.query).length || (id && (!isValidId(id) || !/^"[1-9]\d{0,9}"$/.test(version)))) fail();
      const data = await changePlan(req.user, action, id, version, planInput(action, req.body));
      res.status(['create','generate'].includes(action) ? 201 : 200).json({ success: true, message, data });
    });
}

router.use((error, req, res, next) => {
  if (!(error instanceof MaintenanceScopeRequired)) return next(error);
  res.status(403).json({
    success: false, code: 'MAINTENANCE_SCOPE_REQUIRED',
    message: 'No maintenance service areas are assigned to your account.', data: null,
  });
});

export default router;
