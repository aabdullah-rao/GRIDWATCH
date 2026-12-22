import { randomUUID } from 'node:crypto';
import { writeAudit } from './audit.service.js';
import { validateSafetyPermitTransition } from '../modules/outages/validators/safety-permit.validator.js';
import { fail, fields, text } from '../validators/work-order.validator.js';
import { isValidId } from '../utils/id.js';

function template() {
  try {
    const items = JSON.parse(process.env.SAFETY_PERMIT_CHECKLIST || '[]');
    if (Array.isArray(items) && items.length <= 50 && new Set(items).size === items.length &&
      items.every(item => text(item, 250) === item)) return items;
  } catch { /* Invalid configuration disables requests. */ }
  return [];
}

export async function permitDetails(m, id) {
  const permits = await m.query(`SELECT permit_id,reference,requester_id,requested_at,decision,decided_at,
    reviewer_id,activated_at,activated_by,ended_by,ended_at,reason,valid_from,valid_until,checklist,
    CASE WHEN status IN ('Submitted','Approved','Active') AND valid_until<=clock_timestamp()
      THEN 'Expired' ELSE status END AS status
    FROM safety_permits WHERE work_order_id=$1 ORDER BY permit_id DESC`, [id]);
  return { permits, checklist: template() };
}

// All mutations first lock the scoped parent order, then its one open permit.
export async function currentPermit(m, order) {
  const [permit] = await m.query(`SELECT permit_id,status,requester_id,
    valid_until<=clock_timestamp() AS expired,
    valid_from<=clock_timestamp() AND valid_from=$2 AND valid_until=$3 AND crew_id=$4 AS valid
    FROM safety_permits WHERE work_order_id=$1 AND status IN ('Submitted','Approved','Active')
    FOR UPDATE`, [order.work_order_id, order.scheduled_start, order.scheduled_end, order.crew_id]);
  return permit;
}

const audit = (m, user, action, permitId) => writeAudit(m, {
  action: 'safety_permits.' + action, actorId: user.user_id, permitId,
});

export async function changePermit(m, user, order, action, body) {
  if (!order.permit_required || order.status === 'Completed') fail(409);
  const permit = await currentPermit(m, order);
  if (action === 'request') {
    fields(body, ['confirmations']);
    const items = template();
    if (!items.length || permit) fail(409);
    if (JSON.stringify(body.confirmations) !== JSON.stringify(items)) fail();
    const [row] = await m.query(`INSERT INTO safety_permits
      (work_order_id,reference,crew_id,requester_id,checklist,valid_from,valid_until,status)
      SELECT $1,$2,$3,$4,$5,$6,$7,'Submitted' WHERE clock_timestamp()<$7::timestamptz RETURNING permit_id`,
    [order.work_order_id, randomUUID(), order.crew_id, user.user_id,
      JSON.stringify(items.map(label => ({ label, confirmed: true }))), order.scheduled_start, order.scheduled_end]);
    if (!row) fail(409);
    await audit(m, user, action, row.permit_id);
    return;
  }
  const reasonRequired = ['reject','revoke'].includes(action);
  fields(body, reasonRequired ? ['permit_id','reason'] : ['permit_id']);
  const reason = reasonRequired ? text(body.reason, 500) : null;
  if (!isValidId(body.permit_id)) fail();
  if (!permit || permit.permit_id !== body.permit_id || permit.expired !== (action === 'expire')) fail(409);
  if (action === 'approve' || action === 'reject') {
    if (user.user_id === permit.requester_id) fail(403);
    const status = action === 'approve' ? 'Approved' : 'Rejected';
    if (validateSafetyPermitTransition(permit.status, status, reason).length) fail(409);
    await m.query(`UPDATE safety_permits SET status=$1, decision=$1, reviewer_id=$2,
      decided_at=clock_timestamp(), reason=$3 WHERE permit_id=$4`, [status, user.user_id, reason, permit.permit_id]);
  } else {
    if (action === 'revoke' && !['Approved','Active'].includes(permit.status)) fail(409);
    if (!['expire','revoke'].includes(action)) fail();
    await endPermit(m, user, permit, action === 'expire' ? 'Expired' : 'Revoked', action, reason);
    return;
  }
  await audit(m, user, action, permit.permit_id);
}

export async function endPermit(m, user, permit, status, action, reason) {
  await m.query(`UPDATE safety_permits SET status=$1, ended_by=$2, ended_at=clock_timestamp(),
    reason=$3 WHERE permit_id=$4`, [status, user.user_id, reason, permit.permit_id]);
  await audit(m, user, action, permit.permit_id);
}

export async function verifyExecution(m, user, order, action, permitId) {
  const permit = await currentPermit(m, order);
  if (!permit || permit.expired || !permit.valid) fail(403);
  if (action === 'start' || action === 'activate') {
    if (permitId !== permit.permit_id || validateSafetyPermitTransition(permit.status, 'Active').length) fail(403);
    await m.query("UPDATE safety_permits SET status='Active', activated_by=$1, activated_at=clock_timestamp() WHERE permit_id=$2",
      [user.user_id, permitId]);
    await audit(m, user, 'activate', permitId);
  } else {
    if (permit.status !== 'Active') fail(403);
    return permit;
  }
}
