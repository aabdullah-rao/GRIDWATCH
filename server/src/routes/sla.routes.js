import express, { Router } from 'express';
import authenticate from '../middleware/auth.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { policies, state } from '../services/sla-tracking.service.js';
import { directoryAccess, reportedOutages } from '../services/outage-authorization.service.js';
import { outageIds, local } from '../services/dashboard.service.js';
import db from '../config/data-source.js';
import { fail } from '../validators/work-order.validator.js';
import { isValidId } from '../utils/id.js';

const router = Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
}, authenticate);

router.get('/policies', requirePermission('sla.configure'), async (req, res) => {
  res.json({ success: true, message: 'Current policies.', data: await policies(req.user) });
});

router.post('/policies', trustedRequest, requirePermission('sla.configure'), express.json({ limit: '4kb' }),
  async (req, res) => {
    if (!req.body) fail();
    res.status(201).json({ success: true, message: 'Policy published.', data: await policies(req.user, req.body) });
  });

const date = value => typeof value === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);

router.get('/', requirePermission('outages.read'), async (req, res) => {
  const { outage_id: id, from, to, references } = req.query;
  if (Object.keys(req.query).some(key => !['outage_id','from','to','references'].includes(key)) ||
      (id !== undefined && (!isValidId(id) || Object.keys(req.query).length !== 1)) ||
      (references !== undefined && (typeof references !== 'string' || references.length > 820 ||
        references.split(',').length > 20 || !references)) ||
      ((from !== undefined || to !== undefined) && (!date(from) || !date(to) || from > to))) fail();

  const data = await db.transaction('REPEATABLE READ', async m => {
    let ids;
    if (id) {
      const access = directoryAccess(req.user, reportedOutages, id);
      ids = await access.resolveOutageIds(m, access.authorizeDetail(req.user, id).scope);
      if (!ids?.includes(id)) fail(404);
    } else {
      ids = await outageIds(m, req.user);
      if (!ids) fail(403);
    }
    const [{ now }] = await m.query('SELECT clock_timestamp() AS now');
    const rows = await m.query(`SELECT o.outage_reference,t.milestone,t.deadline,t.completed_at,
        t.breach_detected_at,t.policy_id,p.warning_minutes,o.current_status='Cancelled' AS cancelled
      FROM sla_tracking t JOIN outages o USING(outage_id) JOIN sla_policies p USING(policy_id)
      WHERE o.outage_id=ANY($1::bigint[]) AND o.archived_at IS NULL
        AND ($2::text[] IS NULL OR o.outage_reference=ANY($2))
        AND ($3::date IS NULL OR ${local('o.reported_at')} BETWEEN $3 AND $4::date)
      ORDER BY (t.completed_at IS NULL AND o.current_status<>'Cancelled') DESC,t.deadline,t.outage_id,t.milestone
      LIMIT 40`, [ids, references?.split(',') ?? null, from ?? null, to ?? null]);
    return { now, rows: rows.map(row => ({ ...row, status: state(row, now) })) };
  });
  res.json({ success: true, message: 'SLA milestones retrieved.', data });
});

export default router;
