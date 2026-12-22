import { prepareNotification } from '../modules/outages/services/notification.service.js';
import { outageScopes } from '../config/outage-scopes.js';
import { memberAttempts } from './assignment-access.service.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { crewMembership } from './crew-membership.sql.js';

const technician = 'Field Technician';
const templates = new Map([
  ['handover_submitted', ['Shift handover', 'An incoming handover is ready for review.']],
  ['handover_acknowledged', ['Handover acknowledged', 'The incoming employee confirmed receipt.']],
  ['sla_response', ['Response SLA breached', 'A scoped outage exceeded its response target.']],
  ['sla_restoration', ['Restoration SLA breached', 'A scoped outage exceeded its restoration target.']],
  ['assignment_withdrawn', ['Assignment withdrawn', 'Your crew assignment was withdrawn.']],
  ['assignment_accepted', ['Assignment accepted', 'The crew accepted your dispatch.']],
  ['assignment_rejected', ['Assignment rejected', 'The crew rejected your dispatch. Review coverage.']],
  ['restoration_requested', ['Restoration review', 'A restoration is ready for review.']],
  ['restoration_approved', ['Restoration approved', 'A supervisor approved your restoration request.']],
  ['restoration_rejected', ['Restoration rejected', 'Review the decision before resuming repair.']],
  ['work_order_assigned', ['Work order assigned', 'Your crew has a new scheduled work order.']],
  ['inspection_assigned', ['Inspection assigned', 'You have a new scheduled asset inspection.']],
]);

async function deliver(m, uid, event, key, type, id) {
  if (!m.queryRunner?.isTransactionActive) throw new Error('Notification transaction required.');
  let copy = templates.get(event);
  if (event === 'assignment_received') {
    const prepared = prepareNotification(event,uid,id);
    if (prepared.success) copy = [prepared.data.title,prepared.data.message];
  }
  if (!copy) throw new Error('Invalid notification event.');
  await m.query(`INSERT INTO notifications(recipient_user_id,event_type,event_key,title,message,
    related_entity_type,related_entity_id) VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (recipient_user_id,event_type,event_key) DO NOTHING`,[uid,event,key,...copy,type,id]);
}

async function members(m,crew) {
  return m.query(`SELECT DISTINCT cm.technician_id AS uid FROM crews c JOIN crew_memberships cm USING(crew_id)
    WHERE c.crew_id=$1 AND ${crewMembership('cm.technician_id')} ORDER BY uid`,[crew]);
}

export async function notifyOrder(m,order) {
  for (const {uid} of await members(m,order.crew_id)) {
    if (await hasRoleGrant(m,uid,'work_orders.read',technician)) {
      await deliver(m,uid,'work_order_assigned',order.work_order_id + ':' + order.version,'work_order',order.work_order_id);
    }
  }
}

export async function notifyInspection(m,id,uid) {
  if (await hasRoleGrant(m,uid,'inspections.read',technician)) {
    await deliver(m,uid,'inspection_assigned',id,'inspection',id);
  }
}

async function scoped(m,uid,id,role,extra) {
  if (!outageScopes.get(uid)?.outages.includes(id)) return false;
  for (const key of ['outages.read','assignments.read',...(extra ? [extra] : [])]) {
    if (!await hasRoleGrant(m,uid,key,role)) return false;
  }
  return true;
}

async function assigned(m,uid,id,assignment) {
  if (!await scoped(m,uid,id,technician)) return false;
  const actor = { user_id:uid,role:{role_name:technician} };
  const attempts = await memberAttempts(m,actor,[id]);
  return attempts.some(a => a.crew_assignment_id === assignment);
}

export async function notifyDispatch(m,operation,assignment) {
  const [row] = await m.query(`SELECT a.outage_id,a.crew_id,a.assigned_by,c.home_service_area_id
    FROM crew_assignments a JOIN crews c USING(crew_id) WHERE a.crew_assignment_id=$1`,[assignment]);
  const {outage_id:id,assigned_by:uid} = row;
  if (operation === 'accept' || operation === 'reject') {
    if (outageScopes.get(uid)?.areas.includes(row.home_service_area_id) && await scoped(m,uid,id,'Dispatcher')) {
      await deliver(m,uid,operation === 'accept' ? 'assignment_accepted' : 'assignment_rejected',assignment,'outage',id);
    }
    return;
  }
  for (const member of await members(m,row.crew_id)) {
    if (await assigned(m,member.uid,id,assignment)) {
      await deliver(m,member.uid,operation === 'withdraw' ? 'assignment_withdrawn' : 'assignment_received',assignment,'outage',id);
    }
  }
}

export async function notifyRestoration(m,action,submission) {
  const [row] = await m.query(`SELECT outage_id,submitted_by,crew_assignment_id FROM restoration_submissions
    WHERE submission_id=$1`,[submission]);
  const {outage_id:id,submitted_by:uid} = row;
  if (action === 'submit') {
    for (const reviewer of outageScopes.keys()) {
      if (reviewer !== uid && (await scoped(m,reviewer,id,'Supervisor','outages.approve_restoration') ||
          await scoped(m,reviewer,id,'Supervisor','outages.reject_restoration'))) {
        await deliver(m,reviewer,'restoration_requested',submission,'outage',id);
      }
    }
  } else if (await assigned(m,uid,id,row.crew_assignment_id)) {
    await deliver(m,uid,action === 'approve' ? 'restoration_approved' : 'restoration_rejected',submission,'outage',id);
  }
}

export async function notifyBreach(m, id, milestone) {
  for (const uid of outageScopes.keys()) {
    if (await scoped(m, uid, id, 'Dispatcher') || await scoped(m, uid, id, 'Supervisor')) {
      await deliver(m, uid, 'sla_' + milestone, id, 'outage', id);
    }
  }
}

export function notifyHandover(m, uid, id, acknowledged) {
  return deliver(m, uid, acknowledged ? 'handover_acknowledged' : 'handover_submitted', id, 'handover', id);
}
