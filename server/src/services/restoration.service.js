import { completeMilestone } from './sla-tracking.service.js';
import { notifyRestoration } from './notification.service.js';
import { isDeepStrictEqual } from 'node:util';
import { IsNull } from 'typeorm';
import { outageScopes } from '../config/outage-scopes.js';
import { access, deny, memberAttempts, technician } from './assignment-access.service.js';
import { fieldContext } from './field-work.service.js';
import { requireIndependentReviewer } from './record-authorization.service.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import {
  validateRestorationSubmission, validateRestorationApproval, validateRestorationRejection,
  validateActualRestorationTime, validateOutageClosure,
} from '../modules/outages/validators/restoration.validator.js';

export const grants = {
  submit: 'outages.submit_restoration', approve: 'outages.approve_restoration',
  reject: 'outages.reject_restoration', close: 'outages.close',
};
const pending = 'Pending Restoration Approval';

async function supervisor(m, actor, id, action) {
  const role = 'Supervisor';
  if (actor.role.role_name !== role || !outageScopes.get(actor.user_id)?.outages.includes(id)) deny();
  for (const key of ['outages.read', 'assignments.read', ...(action ? [grants[action]] : [])]) {
    if (!await hasRoleGrant(m, actor.user_id, key, role, !!action)) deny();
  }
  if (!action) {
    let permitted = false;
    for (const op of ['approve', 'reject', 'close']) {
      if (await hasRoleGrant(m, actor.user_id, grants[op], role)) {
        permitted = true;
        break;
      }
    }
    if (!permitted) deny();
  }
  const outage = await m.findOne('Outage', {
    where: { outage_id: id, archived_at: IsNull() },
    select: { outage_id: true, version: true, current_status: true, restoration_submitted_by: true,
      restoration_approved_by: true, actual_restoration_at: true, restoration_type: true },
    ...(action ? { lock: { mode: 'pessimistic_write' } } : {}),
  });
  if (!outage) deny(404);
  return outage;
}

export async function timeline(m, actor, id) {
  let row, ids;
  if (actor.role.role_name === technician) {
    ({ row } = await access(m, actor, id));
    if (!await hasRoleGrant(m, actor.user_id, grants.submit, technician)) deny();
    ids = (await memberAttempts(m, actor, [id])).map(a => a.crew_assignment_id);
    if (!ids.length) deny();
  } else row = await supervisor(m, actor, id);
  const entries = await m.query(`SELECT s.submission_id,s.crew_assignment_id,s.submitted_at,s.restoration_type,
      s.actual_restoration_at,s.evidence,s.repairs,s.work_confirmed,s.safety_confirmed,s.materials_confirmed,
      s.decision,s.decided_at,s.rejection_reason,s.review_confirmed,a.version AS assignment_version,
      (s.submitted_by=$2) AS own
    FROM restoration_submissions s JOIN crew_assignments a USING(outage_id,crew_assignment_id)
    WHERE s.outage_id=$1 AND ($3::bigint[] IS NULL OR s.crew_assignment_id=ANY($3::bigint[]))
    ORDER BY s.submission_id DESC`, [id, actor.user_id, ids ?? null]);
  return { version: row.version, current_status: row.current_status, entries };
}

async function repairs(m, id, assignment) {
  // Keep an immutable copy of the work reviewed, including corrected attempts.
  const rows = await m.query(`SELECT diagnosis_id, diagnosis_details, fault_category, root_cause_category_id,
    repair_started_at, repair_completed_at, repair_activity, version FROM outage_diagnoses
    WHERE outage_id=$1 AND crew_assignment_id=$2 AND btrim(diagnosis_details)<>''
      AND repair_started_at IS NOT NULL AND btrim(repair_activity)<>''
    ORDER BY diagnosis_id FOR UPDATE`, [id, assignment]);
  if (!rows.length) deny(409);
  // Keep legacy snapshots byte-for-byte compatible when there was no material use.
  const materials = await m.query(`SELECT t.diagnosis_id,t.transaction_id,t.quantity,i.code,i.name,i.unit
    FROM material_transactions t JOIN inventory_items i USING(item_id)
    WHERE t.diagnosis_id=ANY($1::bigint[]) ORDER BY t.transaction_id`, [rows.map(row => row.diagnosis_id)]);
  for (const row of rows) {
    const used = materials.filter(item => item.diagnosis_id === row.diagnosis_id);
    if (used.length) row.materials = used;
  }
  return JSON.parse(JSON.stringify(rows));
}

function checkVersion(expected, row, assignment) {
  if (expected !== '"' + row.version + '.' + assignment.version + '"') deny(409);
}

async function move(m, row, actor, status, patch, now) {
  const result = await m.update('Outage', { outage_id: row.outage_id, version: row.version },
    { ...patch, current_status: status, updated_at: now, version: () => 'version + 1' });
  if (result.affected !== 1) deny(409);
  await m.insert('OutageStatusHistory', { outage_id: row.outage_id, from_status: row.current_status,
    to_status: status, changed_by: actor.user_id, changed_at: now });
}

async function log(m, audit, actor, event) {
  if (await audit(m, { actorId: actor.user_id, ...event }) !== true) throw new Error('Audit failed.');
}

const text = value => typeof value === 'string' && !!value.trim() && !value.includes('\0');

export async function submit(m, actor, target, body, expected, audit) {
  const { outageId: id, assignmentId } = target;
  const { evidence, restoration_type: type, actual_restoration_at: actual } = body;
  if (Object.keys(body).length !== 6 || !text(evidence) || !['temporary','permanent'].includes(type) ||
      body.work_confirmed !== true || body.safety_confirmed !== true || body.materials_confirmed !== true ||
      validateActualRestorationTime(actual).length || actual.startsWith('0000')) deny(400);
  const { row, assignment } = await fieldContext(m, actor, target, grants.submit, true);
  checkVersion(expected, row, assignment);
  if (validateRestorationSubmission(row.current_status, actor.user_id, assignment.assignment_status).length) deny(409);
  const snapshot = await repairs(m, id, assignmentId);
  const [prior] = await m.query(`SELECT decision, repairs FROM restoration_submissions
    WHERE outage_id=$1 ORDER BY submission_id DESC LIMIT 1`, [id]);
  if (prior && (prior.decision !== 'Rejected' || !snapshot.some(item =>
    !prior.repairs.some(old => old.diagnosis_id === item.diagnosis_id && old.repair_activity === item.repair_activity)))) deny(409);
  const [{ now, reported_at }] = await m.query('SELECT clock_timestamp() AS now, reported_at FROM outages WHERE outage_id=$1', [id]);
  const recovered = new Date(actual);
  if (recovered > now || recovered < reported_at || snapshot.some(item => recovered < new Date(item.repair_started_at))) deny(400);
  const [saved] = await m.query(`INSERT INTO restoration_submissions
    (outage_id,crew_assignment_id,submitted_by,restoration_type,actual_restoration_at,evidence,repairs,
      work_confirmed,safety_confirmed,materials_confirmed,submitted_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,true,true,true,$8) RETURNING submission_id`,
  [id, assignmentId, actor.user_id, type, recovered, evidence.trim(), JSON.stringify(snapshot), now]);
  await move(m, row, actor, pending, { restoration_submitted_by: actor.user_id,
    restoration_type: type, actual_restoration_at: recovered }, now);
  await notifyRestoration(m,'submit',saved.submission_id);
  await log(m, audit, actor, { action: 'restorations.submit', submissionId: saved.submission_id });
}

export async function decide(m, actor, target, action, body, expected, audit) {
  const { outageId: id, submissionId } = target;
  const uid = actor.user_id;
  const closing = action === 'close';
  const approving = action === 'approve';
  if (Object.keys(body).length !== (closing ? 0 : 1) ||
      (approving && body.review_confirmed !== true) || (action === 'reject' && !text(body.reason))) deny(400);
  const row = await supervisor(m, actor, id, action);
  const [item] = await m.query(`SELECT * FROM restoration_submissions
    WHERE outage_id=$1 AND submission_id=$2 FOR UPDATE`, [id, submissionId]);
  if (!item) deny(404);
  if (item.decision !== (closing ? 'Approved' : 'Pending') || row.restoration_submitted_by !== item.submitted_by ||
      row.current_status !== (closing ? 'Restored' : pending)) deny(409);
  await requireIndependentReviewer(m, actor, id);
  const assignmentId = item.crew_assignment_id;
  const where = { outage_id: id, crew_assignment_id: assignmentId };
  const parent = await m.findOneBy('CrewAssignment', where);
  if (!parent) deny(404);
  await m.query('SELECT crew_id FROM crews WHERE crew_id=$1 FOR UPDATE', [parent.crew_id]);
  const assignment = await m.findOne('CrewAssignment', { where, lock: { mode: 'pessimistic_write' } });
  if (!assignment || assignment.crew_id !== parent.crew_id || assignment.assignment_status !== 'Accepted') deny(409);
  checkVersion(expected, row, assignment);
  const [{ now }] = await m.query('SELECT clock_timestamp() AS now');
  if (closing) {
    if (validateOutageClosure(row.current_status, uid).length || row.restoration_approved_by !== item.decided_by) deny(409);
    const result = await m.update('CrewAssignment', { ...where, version: assignment.version },
      { assignment_status: 'Completed', completed_at: now, version: () => 'version + 1' });
    if (result.affected !== 1) deny(409);
    await m.insert('AssignmentHistory', { crew_assignment_id: assignmentId, from_status: 'Accepted',
      to_status: 'Completed', acted_by: uid, acted_at: now });
    await move(m, row, actor, 'Closed', { closed_by: uid, closed_at: now }, now);
    await log(m, audit, actor, { action: 'assignments.complete', assignmentId });
    await log(m, audit, actor, { action: 'outages.close', outageId: id });
    return;
  }
  if (approving) {
    if (validateRestorationApproval(row.current_status, uid, item.submitted_by).length ||
        row.actual_restoration_at?.getTime() !== item.actual_restoration_at.getTime() ||
        row.restoration_type !== item.restoration_type ||
        !isDeepStrictEqual(item.repairs, await repairs(m, id, assignmentId))) deny(409);
  } else {
    if (validateRestorationRejection(row.current_status, uid, body.reason).length) deny(400);
    // Reopen completed repair notes for corrections. Prior times remain in the snapshot.
    await m.query(`UPDATE outage_diagnoses SET repair_completed_at=NULL,version=version+1
      WHERE outage_id=$1 AND crew_assignment_id=$2 AND repair_completed_at IS NOT NULL`, [id, assignmentId]);
  }
  const changed = await m.query(`WITH decision_update AS (UPDATE restoration_submissions SET decided_by=$1,decided_at=$2,decision=$3,
    review_confirmed=$4,rejection_reason=$5 WHERE submission_id=$6 AND decision='Pending' RETURNING submission_id) SELECT * FROM decision_update`,
  [uid, now, approving ? 'Approved' : 'Rejected', approving, approving ? null : body.reason.trim(), submissionId]);
  if (changed.length !== 1) deny(409);
  await move(m, row, actor, approving ? 'Restored' : 'Repair In Progress',
    approving ? { restoration_approved_by: uid, restoration_approved_at: now }
      : { restoration_submitted_by: null, actual_restoration_at: null, restoration_type: null }, now);
  if (approving) await completeMilestone(m, id, 'restoration');
  await notifyRestoration(m,action,submissionId);
  await log(m, audit, actor, { action: 'restorations.' + action, submissionId });
}
