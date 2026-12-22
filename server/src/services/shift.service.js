import db from '../config/data-source.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { writeAudit } from './audit.service.js';
import { notifyHandover } from './notification.service.js';
import { fields, fail, instant, text } from '../validators/work-order.validator.js';
import { isValidId } from '../utils/id.js';
import { validateShiftHandoverTransition, validateShiftReferences } from '../modules/outages/validators/shift-handover.validator.js';
import { sharedItems, itemKey, kinds } from './handover-items.service.js';

const roles = ['Dispatcher','Supervisor','Field Technician','Maintenance Planner'];
const administrator = 'Administrator';
const eligible = `u.is_active AND u.account_status='active' AND u.archived_at IS NULL`;
const shiftRows = `SELECT s.shift_id,s.user_id,u.full_name,r.role_name,s.starts_at,s.ends_at,s.cancelled_at
  FROM shifts s JOIN users u ON u.user_id=s.user_id JOIN roles r ON r.role_id=s.role_id`;
const linked = `SELECT h.handover_id,h.outgoing_shift_id,h.incoming_shift_id,h.status,h.version,
  h.created_at,h.submitted_at,h.acknowledged_at,o.user_id AS sender,i.user_id AS recipient,
  o.ends_at AS changeover FROM handovers h JOIN shifts o ON h.outgoing_shift_id=o.shift_id
  JOIN shifts i ON h.incoming_shift_id=i.shift_id`;

async function grant(m, actor, key) {
  if (!await hasRoleGrant(m, actor.user_id, key, actor.role_name, true)) fail(403);
}

export async function run(user, operation) {
  const actor = { user_id: user.user_id, role_name: user.role.role_name };
  try {
    return await db.transaction('SERIALIZABLE', async m => {
      await grant(m, actor, 'shifts.read');
      if (actor.role_name === administrator) await grant(m, actor, 'shifts.manage');
      else if (!roles.includes(actor.role_name)) fail(403);
      return operation(m, actor);
    });
  } catch (error) {
    if (['23505','23P01','40P01','40001'].includes(error.code)) fail(409);
    throw error;
  }
}

export async function overview(m, actor) {
  const [{ now }] = await m.query('SELECT clock_timestamp() AS now');
  if (actor.role_name === administrator) {
    await grant(m, actor, 'users.read');
    const employees = await m.query(`SELECT u.user_id,u.full_name,r.role_name FROM users u JOIN roles r USING(role_id)
      WHERE ${eligible} AND r.role_name=ANY($1) ORDER BY u.full_name,u.user_id`, [roles]);
    return { now, employees, shifts: await m.query(shiftRows + ' ORDER BY s.starts_at DESC') };
  }
  const shifts = await m.query(`${shiftRows} WHERE s.cancelled_at IS NULL AND r.role_name=$2 AND
    (s.user_id=$1 OR (u.role_id=s.role_id AND ${eligible} AND EXISTS (
      SELECT 1 FROM shifts mine WHERE mine.user_id=$1 AND mine.role_id=s.role_id AND mine.cancelled_at IS NULL
      AND mine.ends_at=s.starts_at AND mine.starts_at<=$3 AND mine.ends_at>$3)))
    ORDER BY s.starts_at DESC`, [actor.user_id,actor.role_name,now]);
  const records = await m.query(`${linked} WHERE o.user_id=$1 OR (i.user_id=$1 AND h.status<>'Draft')
    ORDER BY h.handover_id DESC`, [actor.user_id]);
  return { now, shifts, records };
}

export async function schedule(m, actor, body) {
  if (actor.role_name !== administrator) fail(403);
  await grant(m, actor, 'users.read');
  fields(body, ['user_id','starts_at','ends_at']);
  const start = instant(body.starts_at);
  const end = instant(body.ends_at);
  if (!isValidId(body.user_id) || end <= start) fail();
  const [employee] = await m.query(`SELECT u.user_id,u.role_id,r.role_name FROM users u JOIN roles r USING(role_id)
    WHERE u.user_id=$1 AND ${eligible} AND r.role_name=ANY($2) FOR SHARE`, [body.user_id,roles]);
  if (!employee) fail(404);
  for (const key of ['shifts.read','handovers.submit','handovers.acknowledge']) await grant(m, employee, key);
  const [saved] = await m.query(`INSERT INTO shifts(user_id,role_id,starts_at,ends_at,created_by)
    SELECT $1,$2,$3,$4,$5 WHERE $4::timestamptz>clock_timestamp() RETURNING shift_id`,
  [body.user_id,employee.role_id,start,end,actor.user_id]);
  if (!saved) fail(409);
  await writeAudit(m, { actorId: actor.user_id, action: 'shifts.schedule', shiftId: saved.shift_id });
  return saved;
}

export async function cancel(m, actor, id) {
  if (actor.role_name !== administrator) fail(403);
  const [shift] = await m.query('SELECT shift_id FROM shifts WHERE shift_id=$1 FOR UPDATE',[id]);
  if (!shift) fail(404);
  const rows = await m.query(`WITH changed AS (UPDATE shifts SET cancelled_at=clock_timestamp()
    WHERE shift_id=$1 AND starts_at>clock_timestamp() AND cancelled_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM handovers WHERE outgoing_shift_id=$1 OR incoming_shift_id=$1)
    RETURNING shift_id) SELECT * FROM changed`, [id]);
  if (!rows.length) fail(409);
  await writeAudit(m, { actorId: actor.user_id, action: 'shifts.cancel', shiftId: id });
  return rows[0];
}

async function participants(m, actor, target, preparing) {
  const { outgoing_shift_id: out, incoming_shift_id: into } = target;
  if (!isValidId(out) || !isValidId(into) || validateShiftReferences(out, into).length) fail();
  const rows = await m.query(`${shiftRows} WHERE s.shift_id=ANY($1::bigint[]) AND s.cancelled_at IS NULL
    AND u.role_id=s.role_id AND ${eligible} ORDER BY s.shift_id FOR SHARE OF u,s`, [[out,into]]);
  const outgoing = rows.find(r => r.shift_id === out);
  const incoming = rows.find(r => r.shift_id === into);
  if (!outgoing || !incoming || outgoing.user_id === incoming.user_id ||
      outgoing.role_name !== actor.role_name || incoming.role_name !== actor.role_name ||
      +outgoing.ends_at !== +incoming.starts_at ||
      (actor.user_id !== outgoing.user_id && (preparing || actor.user_id !== incoming.user_id))) fail(403);
  await grant(m, outgoing, 'shifts.read');
  await grant(m, incoming, 'shifts.read');
  await grant(m, outgoing, 'handovers.submit');
  await grant(m, incoming, 'handovers.acknowledge');
  return { outgoing, incoming };
}

async function timeGate(m, pair, acknowledge = false) {
  const [{ now }] = await m.query('SELECT clock_timestamp() AS now');
  if (acknowledge ? now < pair.incoming.starts_at :
    now < pair.outgoing.starts_at || now >= pair.outgoing.ends_at) fail(409);
}

export async function choices(m, actor, query) {
  fields(query, ['outgoing_shift_id','incoming_shift_id']);
  const pair = await participants(m, actor, query, true);
  await timeGate(m, pair);
  return [...(await sharedItems(m, pair, true)).values()];
}

async function saveItems(m, id, items) {
  await m.query('DELETE FROM handover_items WHERE handover_id=$1',[id]);
  for (const row of items) {
    await m.query(`INSERT INTO handover_items(handover_id,outage_id,crew_assignment_id,work_order_id,snapshot)
      VALUES ($1,$2,$3,$4,$5)`, [id, ...kinds.map(key => row[key] ?? null), row]);
  }
}

export async function draft(m, actor, body) {
  fields(body, ['outgoing_shift_id','incoming_shift_id','notes','items','version']);
  const { outgoing_shift_id: out, incoming_shift_id: into, notes, items, version } = body;
  if (!Array.isArray(items) || !items.length || items.length > 100 || new Set(items).size !== items.length ||
      !Number.isSafeInteger(version) || version < 0) fail();
  const pair = await participants(m, actor, body, true);
  const visible = await sharedItems(m, pair, true);
  if (items.some(key => !visible.has(key))) fail(403);
  await timeGate(m, pair);
  const params = [out,into,notes === null || notes === '' ? null : text(notes,2000)];
  const [result] = version === 0
    ? await m.query(`INSERT INTO handovers(outgoing_shift_id,incoming_shift_id,notes)
        VALUES ($1,$2,$3) RETURNING handover_id,version`,params)
    : await m.query(`WITH saved AS (UPDATE handovers SET notes=$3,version=version+1
        WHERE outgoing_shift_id=$1 AND incoming_shift_id=$2 AND status='Draft' AND version=$4
        RETURNING handover_id,version) SELECT * FROM saved`, [...params,version]);
  if (!result) fail(409);
  await saveItems(m, result.handover_id, items.map(key => visible.get(key)));
  await writeAudit(m,{ actorId:actor.user_id, action:'handovers.draft', handoverId:result.handover_id });
  return result;
}

export async function review(m, actor, id, action, version) {
  const [record] = await m.query(`${linked} WHERE h.handover_id=$1
    AND (o.user_id=$2 OR (i.user_id=$2 AND h.status<>'Draft')) ${action ? 'FOR UPDATE OF h' : ''}`,[id,actor.user_id]);
  if (!record) fail(404);
  const submit = action === 'submit';
  const pair = await participants(m, actor, record, submit);
  if (action && actor.user_id !== (submit ? record.sender : record.recipient)) fail(403);
  if (action && (record.version !== version || validateShiftHandoverTransition(record.status,
    submit ? 'Submitted' : 'Acknowledged').length)) fail(409);
  const saved = await m.query('SELECT snapshot FROM handover_items WHERE handover_id=$1 ORDER BY item_id',[id]);
  const visible = await sharedItems(m, pair, submit);
  if (!saved.length || saved.some(row => !visible.has(itemKey(row.snapshot)))) fail(403);
  const current = saved.map(row => visible.get(itemKey(row.snapshot)));
  if (!action) {
    const [{ notes }] = await m.query('SELECT notes FROM handovers WHERE handover_id=$1',[id]);
    return { ...record, notes, items: saved.map(row => row.snapshot), current };
  }
  if (submit) await saveItems(m, id, current);
  await timeGate(m, pair, !submit);
  await m.query(submit
    ? "UPDATE handovers SET status='Submitted',submitted_at=clock_timestamp(),version=version+1 WHERE handover_id=$1"
    : "UPDATE handovers SET status='Acknowledged',acknowledged_at=clock_timestamp(),version=version+1 WHERE handover_id=$1", [id]);
  await writeAudit(m,{ actorId:actor.user_id, action:'handovers.' + action, handoverId:id });
  await notifyHandover(m, submit ? record.recipient : record.sender, id, !submit);
  return { handover_id:id };
}
