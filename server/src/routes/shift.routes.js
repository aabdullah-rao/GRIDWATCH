import express, { Router } from 'express';
import authenticate from '../middleware/auth.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { isValidId } from '../utils/id.js';
import { fields, fail } from '../validators/work-order.validator.js';
import { run, overview, schedule, cancel, choices, draft, review } from '../services/shift.service.js';

const router = Router();
router.use((req, res, next) => {
  res.set('Cache-Control','no-store');
  next();
}, authenticate, requirePermission('shifts.read'));

function handle(operation, message, status = 200) {
  return async (req, res) => {
    if (req.params.id && !isValidId(req.params.id)) fail();
    const data = await run(req.user, (m, actor) => operation(m, actor, req));
    res.status(status).json({ success: true, message, data });
  };
}

router.get('/', handle(overview, 'Shift schedule retrieved.'));
router.get('/choices', requirePermission('handovers.submit'),
  handle((m,a,r) => choices(m,a,r.query), 'Shared pending items retrieved.'));
router.get('/:id', handle((m,a,r) => review(m,a,r.params.id), 'Handover retrieved.'));

function post(path, key, operation, message, status) {
  router.post(path, trustedRequest, requirePermission(key), express.json({ limit: '32kb' }),
    handle(operation, message, status));
}

post('/schedule', 'shifts.manage', (m,a,r) => schedule(m,a,r.body), 'Shift scheduled.', 201);
post('/schedule/:id/cancel', 'shifts.manage', (m,a,r) => {
  fields(r.body, []);
  return cancel(m,a,r.params.id);
}, 'Shift cancelled.');
post('/draft', 'handovers.submit', (m,a,r) => draft(m,a,r.body), 'Draft saved.');
for (const action of ['submit','acknowledge']) {
  post('/:id/' + action, 'handovers.' + action, (m,a,r) => {
    fields(r.body, ['version']);
    if (!Number.isSafeInteger(r.body.version) || r.body.version < 1) fail();
    return review(m,a,r.params.id,action,r.body.version);
  }, action === 'submit' ? 'Handover submitted.' : 'Receipt acknowledged.');
}

export default router;
