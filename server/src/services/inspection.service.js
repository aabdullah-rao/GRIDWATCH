import { notifyInspection } from './notification.service.js';
import db from '../config/data-source.js';
import { workAreas } from '../config/work-order-scopes.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { requireActiveCrewMember } from './record-authorization.service.js';
import { writeAudit } from './audit.service.js';
import { writeOrder } from './work-order.service.js';
import { validateAsset } from '../validators/asset.validator.js';
import { fail, instant, validateOrder } from '../validators/work-order.validator.js';
import { isValidId } from '../utils/id.js';

const planner = 'Maintenance Planner';
const technician = 'Field Technician';
const day = "(statement_timestamp() AT TIME ZONE 'Asia/Karachi')::date";

function fields(obj, names) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) ||
      names.length !== Object.keys(obj).length || !names.every(k => Object.hasOwn(obj, k))) fail();
}

function text(value, max) {
  if (typeof value !== 'string' || !value.isWellFormed() || value.includes('\0') ||
      !value.trim() || [...value.trim()].length > max) fail();
  return value.trim();
}

async function scope(m, user, action = 'read') {
  const role = user.role.role_name;
  const write = !['read','options'].includes(action);
  const gates = {
    read: [[planner, technician, 'Supervisor']],
    options: [[planner], 'inspections.schedule', 'assets.read', 'crews.read'],
    schedule: [[planner], 'inspections.schedule', 'assets.read', 'crews.read'],
    start: [[technician], 'inspections.perform'],
    complete: [[technician], 'inspections.perform'],
    corrective: [[planner], 'work_orders.create'],
  };
  const [roles, ...keys] = gates[action];
  if (!roles.includes(role)) fail(403);
  for (const key of ['inspections.read', ...keys]) {
    if (!await hasRoleGrant(m, user.user_id, key, role, write)) fail(403);
  }
  const areas = workAreas.get(user.user_id) ?? [];
  if (role !== technician && !areas.length) fail(403);
  return { areas, tech: role === technician, uid: user.user_id };
}

export async function choices(user) {
  return db.transaction('REPEATABLE READ', async m => {
    const { areas } = await scope(m, user, 'options');
    const assets = await m.query(`SELECT a.asset_id,a.asset_tag,a.asset_name,z.service_area_id,s.area_name
      FROM assets a JOIN zones z USING(zone_id) JOIN service_areas s USING(service_area_id)
      WHERE s.service_area_id=ANY($1::bigint[]) AND s.is_active AND z.is_active
        AND a.asset_status='active' AND a.archived_at IS NULL ORDER BY a.asset_tag`, [areas]);
    const technicians = await m.query(`SELECT u.user_id AS technician_id,u.full_name,c.crew_id,c.crew_name,
      c.home_service_area_id AS service_area_id FROM crew_memberships cm JOIN crews c USING(crew_id)
      JOIN technician_profiles p USING(technician_id) JOIN users u ON u.user_id=p.technician_id
      JOIN roles r USING(role_id) WHERE c.home_service_area_id=ANY($1::bigint[]) AND c.is_active
      AND u.is_active AND u.archived_at IS NULL AND u.account_status='active' AND r.role_name='Field Technician'
      AND p.employment_status='active' AND ${day} BETWEEN cm.valid_from AND coalesce(cm.valid_to,'infinity'::date)
      GROUP BY u.user_id,c.crew_id HAVING count(*)=1 ORDER BY u.full_name,c.crew_name`, [areas]);
    return { assets, technicians };
  });
}

const select = `SELECT i.inspection_id,i.asset_id,i.crew_id,i.service_area_id,i.technician_id,i.status,
  i.scheduled_start,i.scheduled_end,i.permit_required,i.started_at,i.completed_at,i.version,
  i.condition_score,i.condition_label,a.asset_tag,a.asset_name,a.xmin::text AS asset_revision,
  u.full_name AS technician_name,c.crew_name,s.area_name FROM asset_inspections i
  JOIN assets a USING(asset_id) JOIN users u ON u.user_id=i.technician_id
  JOIN crews c USING(crew_id) JOIN service_areas s ON s.service_area_id=i.service_area_id`;

function visibility({ tech, uid, areas }) {
  if (!tech) return ['i.service_area_id=ANY($1::bigint[])', areas];
  return [`i.technician_id=$1 AND c.is_active AND c.home_service_area_id=i.service_area_id
    AND 1=(SELECT count(*) FROM crew_memberships cm JOIN technician_profiles p USING(technician_id)
      WHERE cm.crew_id=i.crew_id AND cm.technician_id=$1 AND p.employment_status='active'
      AND ${day} BETWEEN cm.valid_from AND coalesce(cm.valid_to,'infinity'::date))`, uid];
}

async function one(m, auth, id, lock = false) {
  const [where, value] = visibility(auth);
  const [row] = await m.query(`${select} WHERE ${where} AND i.inspection_id=$2 ${lock ? 'FOR UPDATE OF i' : ''}`, [value, id]);
  if (!row) fail(404);
  return row;
}

export function inspections(user, query) {
  const { status = '', search = '', page = '1', asset_id = '' } = query;
  if (Object.keys(query).some(k => !['status','search','page','asset_id'].includes(k)) ||
      !['','Scheduled','In Progress','Completed'].includes(status) || typeof search !== 'string' ||
      search.includes('\0') || search.length > 100 || typeof page !== 'string' || !/^[1-9]\d{0,5}$/.test(page) ||
      (asset_id !== '' && !isValidId(asset_id))) fail();
  return db.transaction('REPEATABLE READ', async m => {
    const [where, value] = visibility(await scope(m, user));
    const source = `${select} WHERE ${where} AND ($2='' OR i.status=$2)
      AND strpos(lower(concat_ws(' ',a.asset_tag,a.asset_name,u.full_name,c.crew_name)),lower($3))>0
      AND ($4='' OR i.asset_id::text=$4)`;
    const params = [value, status, search.trim(), asset_id];
    const [{ total }] = await m.query('SELECT count(*)::int AS total FROM (' + source + ') scoped', params);
    const data = await m.query(source + ' ORDER BY i.status=\'Completed\',i.scheduled_start DESC,i.inspection_id DESC LIMIT 20 OFFSET $5',
      [...params, (Number(page) - 1) * 20]);
    return { data, meta: { page: Number(page), total, totalPages: Math.ceil(total / 20) } };
  });
}

const items = (m, id) => m.query(`SELECT item_id,prompt,result,finding,work_order_id
  FROM inspection_items WHERE inspection_id=$1 ORDER BY item_id`, [id]);

export function inspection(user, id) {
  return db.transaction('REPEATABLE READ', async m => {
    const row = await one(m, await scope(m, user), id);
    const checklist = await items(m, id);
    const history = await m.query(`SELECT action,version,occurred_at,details FROM inspection_history
      WHERE inspection_id=$1 ORDER BY version DESC`, [id]);
    return { ...row, checklist, history };
  });
}

async function asset(m, auth, id, area) {
  const [row] = await m.query(`SELECT a.condition_score,a.condition_label,a.xmin::text AS revision,z.service_area_id
    FROM assets a JOIN zones z USING(zone_id) JOIN service_areas s USING(service_area_id)
    WHERE a.asset_id=$1 AND a.asset_status='active' AND a.archived_at IS NULL AND s.is_active AND z.is_active
    FOR UPDATE OF a FOR SHARE OF z,s`, [id]);
  if (!row || (!auth.tech && !auth.areas.includes(row.service_area_id))) fail(404);
  if (area && row.service_area_id !== area) fail(409);
  return row;
}

async function staffing(m, crew, tech, area) {
  const [row] = await m.query(`SELECT crew_id FROM crews WHERE crew_id=$1
    AND home_service_area_id=$2 AND is_active FOR UPDATE`, [crew, area]);
  if (!row) fail(409);
  await m.query(`SELECT cm.crew_membership_id FROM crew_memberships cm
    JOIN technician_profiles p USING(technician_id) JOIN users u ON u.user_id=p.technician_id
    JOIN roles r USING(role_id) WHERE cm.crew_id=$1 AND cm.technician_id=$2 FOR SHARE`, [crew, tech]);
  await requireActiveCrewMember(m, { user_id: tech }, crew);
}

async function schedule(m, auth, body) {
  fields(body, ['asset_id','crew_id','technician_id','scheduled_start','scheduled_end','permit_required','checklist']);
  const { asset_id, crew_id, technician_id, permit_required, checklist } = body;
  if (![asset_id,crew_id,technician_id].every(isValidId) || typeof permit_required !== 'boolean' ||
      !Array.isArray(checklist) || !checklist.length || checklist.length > 50) fail();
  const prompts = checklist.map(item => text(item, 250));
  if (new Set(prompts.map(s => s.toLowerCase())).size !== prompts.length) fail();
  const start = instant(body.scheduled_start);
  const end = instant(body.scheduled_end);
  if (end <= start || end.getTime() <= Date.now()) fail();
  const { service_area_id } = await asset(m, auth, asset_id);
  await staffing(m, crew_id, technician_id, service_area_id);
  const [row] = await m.query(`INSERT INTO asset_inspections(asset_id,crew_id,technician_id,scheduled_start,
    scheduled_end,permit_required,service_area_id,scheduled_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    RETURNING inspection_id,version`, [asset_id,crew_id,technician_id,start,end,permit_required,service_area_id,auth.uid]);
  await m.query('INSERT INTO inspection_items(inspection_id,prompt) SELECT $1,unnest($2::text[])', [row.inspection_id,prompts]);
  return row;
}

async function complete(m, row, body, previous) {
  fields(body, ['responses','asset_revision','condition_score','condition_label']);
  const { responses, asset_revision, condition_score, condition_label } = body;
  if (asset_revision !== previous.revision) fail(409);
  const { values } = validateAsset({ revision: asset_revision, condition_score, condition_label }, 'update');
  if (!values.condition_label || values.condition_score == null || !Array.isArray(responses)) fail();
  const required = new Set((await items(m, row.inspection_id)).map(item => item.item_id));
  if (!required.size || required.size !== responses.length) fail();
  for (const answer of responses) {
    fields(answer, ['item_id','result','finding']);
    if (!required.delete(answer.item_id) || !['Pass','Fail'].includes(answer.result)) fail();
    const finding = answer.result === 'Pass' && (answer.finding === '' || answer.finding === null) ? null : text(answer.finding, 4000);
    await m.query('UPDATE inspection_items SET result=$1,finding=$2 WHERE inspection_id=$3 AND item_id=$4',
      [answer.result, finding, row.inspection_id, answer.item_id]);
  }
  await m.query('UPDATE assets SET condition_score=$1, condition_label=$2,updated_at=clock_timestamp() WHERE asset_id=$3',
    [values.condition_score, values.condition_label, row.asset_id]);
  await m.query(`UPDATE asset_inspections SET status='Completed', completed_at=clock_timestamp(),
    condition_score=$1,condition_label=$2,version=version+1 WHERE inspection_id=$3`,
  [values.condition_score, values.condition_label, row.inspection_id]);
  return { previous_score: previous.condition_score, previous_label: previous.condition_label, ...values };
}

export async function changeInspection(user, action, id, itemId, expected, body) {
  try {
    return await db.transaction(async m => {
      const auth = await scope(m, user, action);
      let details = {};
      let row;
      if (action === 'schedule') row = await schedule(m, auth, body);
      else {
        row = await one(m, auth, id, true);
        if (expected !== '"' + row.version + '"') fail(409);
        const previous = await asset(m, auth, row.asset_id, row.service_area_id);
        if (action === 'corrective') {
          if (row.status !== 'Completed') fail(409);
          const [item] = await m.query(`SELECT result,work_order_id FROM inspection_items
            WHERE inspection_id=$1 AND item_id=$2 FOR UPDATE`, [id,itemId]);
          if (!item) fail(404);
          if (item.result !== 'Fail' || item.work_order_id) fail(409);
          const input = validateOrder('create', body);
          if (input.asset_id !== row.asset_id) fail();
          const order = await writeOrder(user, 'create', null, null, input, m);
          await m.query('UPDATE inspection_items SET work_order_id=$1 WHERE item_id=$2', [order.work_order_id,itemId]);
          await m.query('UPDATE asset_inspections SET version=version+1 WHERE inspection_id=$1', [id]);
          details = { item_id: itemId, work_order_id: order.work_order_id };
        } else {
          if (row.permit_required) fail(403);
          await staffing(m, row.crew_id, auth.uid, row.service_area_id);
          if (action === 'start') {
            fields(body, []);
            const [{ now }] = await m.query('SELECT clock_timestamp() AS now');
            if (row.status !== 'Scheduled' || now < row.scheduled_start || now >= row.scheduled_end) fail(409);
            await m.query(`UPDATE asset_inspections SET status='In Progress',started_at=$1,version=version+1
              WHERE inspection_id=$2`, [now,id]);
          } else {
            if (row.status !== 'In Progress') fail(409);
            details = await complete(m, row, body, previous);
            await writeAudit(m, { actorId: auth.uid, action: 'assets.update', assetId: row.asset_id });
          }
        }
        row.version++;
      }
      await m.query(`INSERT INTO inspection_history(inspection_id,version,actor_id,action,details)
        VALUES ($1,$2,$3,$4,$5)`, [row.inspection_id,row.version,auth.uid,action,details]);
      await writeAudit(m, { actorId: auth.uid, action: 'inspections.' + action, inspectionId: row.inspection_id });
      if (action === 'schedule') await notifyInspection(m,row.inspection_id,body.technician_id);
      return { inspection_id: row.inspection_id, version: row.version, ...details };
    });
  } catch (error) {
    if (['23505','23P01','40P01'].includes(error.code)) fail(409);
    throw error;
  }
}

export { scope as inspectionScope, visibility as inspectionVisibility };
