import { permitDetails, currentPermit, changePermit, endPermit, verifyExecution } from './safety-permit.service.js';
import { crewMembership } from './crew-membership.sql.js';
import { notifyOrder } from './notification.service.js';
import db from '../config/data-source.js';
import { workAreas } from '../config/work-order-scopes.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { requireActiveCrewMember } from './record-authorization.service.js';
import { writeAudit } from './audit.service.js';
import { fail } from '../validators/work-order.validator.js';

const planner = 'Maintenance Planner';
const field = 'Field Technician';

async function authorize(m, user, action) {
  const role = user.role.role_name;
  const planning = ['create','update','options'].includes(action);
  const lock = !['options','read'].includes(action);
  const allowed = planning ? [planner] : lock ? [field] : [planner, field, 'Supervisor'];
  if (!allowed.includes(role)) fail(403);
  const keys = ['work_orders.read'];
  if (lock) keys.push('work_orders.' + (action === 'start' ? 'progress' : action));
  if (planning) keys.push('assets.read', 'crews.read');
  for (const key of keys) if (!await hasRoleGrant(m, user.user_id, key, role, lock)) fail(403);
  if (action === 'options' && !await hasRoleGrant(m, user.user_id, 'work_orders.create', role) &&
      !await hasRoleGrant(m, user.user_id, 'work_orders.update', role)) fail(403);
  const areas = workAreas.get(user.user_id) ?? [];
  if (role !== field && !areas.length) fail(403);
  return areas;
}

export const membership = crewMembership('$1');

const columns = `w.work_order_id,w.title,w.instructions,w.priority,w.asset_id,w.crew_id,w.service_area_id,
  w.scheduled_start,w.scheduled_end,w.permit_required,w.status,w.progress,w.version,w.started_at,w.completed_at,
  a.asset_tag,a.asset_name,c.crew_name,c.crew_code,s.area_name`;

function scoped(user, areas) {
  const tech = user.role.role_name === field;
  return {
    sql: `FROM work_orders w JOIN assets a USING(asset_id) JOIN crews c USING(crew_id)
      JOIN service_areas s ON s.service_area_id=w.service_area_id
      WHERE ${tech ? membership : 'w.service_area_id=ANY($1::bigint[])'}`,
    parameter: tech ? user.user_id : areas,
  };
}

export async function orderScope(m,user) {
  return scoped(user, await authorize(m,user,'read'));
}

export function listOrders(user, query) {
  return db.transaction('REPEATABLE READ', async m => {
    const { sql, parameter } = await orderScope(m,user);
    const { page, limit, status, priority, search } = query;
    const from = sql + ` AND ($2='' OR w.status=$2) AND ($3='' OR w.priority=$3)
      AND strpos(lower(concat_ws(' ', w.title,w.work_order_id,a.asset_tag,a.asset_name,c.crew_name,c.crew_code)),lower($4))>0`;
    const params = [parameter, status, priority, search];
    const [{ total }] = await m.query('SELECT count(*)::int AS total ' + from, params);
    const data = await m.query(`SELECT ${columns} ${from} ORDER BY w.status='Completed',w.scheduled_start,w.work_order_id
      LIMIT $5 OFFSET $6`, [...params, limit, (page - 1) * limit]);
    return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  });
}

export function options(user) {
  return db.transaction('REPEATABLE READ', async m => {
    const areas = await authorize(m, user, 'options');
    const assets = await m.query(`SELECT a.asset_id,a.asset_tag,a.asset_name,s.service_area_id,s.area_name
      FROM assets a JOIN zones z USING(zone_id) JOIN service_areas s USING(service_area_id)
      WHERE s.service_area_id=ANY($1::bigint[]) AND a.asset_status='active' AND a.archived_at IS NULL
      AND z.is_active AND s.is_active ORDER BY a.asset_tag`, [areas]);
    const crews = await m.query(`SELECT crew_id,crew_code,crew_name,home_service_area_id FROM crews
      WHERE is_active AND home_service_area_id=ANY($1::bigint[]) ORDER BY crew_code`, [areas]);
    return { assets, crews };
  });
}

async function get(m, user, areas, id, lock = false) {
  const { sql, parameter } = scoped(user, areas);
  const [row] = await m.query(`SELECT ${columns} ${sql} AND w.work_order_id=$2 ${lock ? 'FOR UPDATE OF w' : ''}`,
    [parameter, id]);
  if (!row) fail(404);
  return row;
}

export function orderDetail(user, id) {
  return db.transaction('REPEATABLE READ', async m => {
    const row = await get(m, user, await authorize(m, user, 'read'), id);
    const history = await m.query(`SELECT version,action,occurred_at,note,snapshot
      FROM work_order_history WHERE work_order_id=$1 ORDER BY version DESC`, [id]);
    return { ...row, history, ...(row.permit_required ? await permitDetails(m, id) : {}) };
  });
}

async function resources(m, user, areas, asset, crew, previous, planning) {
  const [resource] = await m.query(`SELECT s.service_area_id FROM assets a JOIN zones z USING(zone_id)
    JOIN service_areas s USING(service_area_id) JOIN crews c ON c.home_service_area_id=s.service_area_id
    WHERE a.asset_id=$1 AND c.crew_id=$2 AND a.asset_status='active' AND a.archived_at IS NULL
      AND s.is_active AND z.is_active AND c.is_active FOR SHARE`, [asset, crew]);
  if (!resource || (planning && !areas.includes(resource.service_area_id)) ||
      (previous && previous.service_area_id !== resource.service_area_id)) fail(409);
  if (!planning) {
    await m.query(`SELECT cm.crew_membership_id FROM crew_memberships cm
      JOIN technician_profiles p USING(technician_id)
      WHERE cm.crew_id=$1 AND cm.technician_id=$2 FOR SHARE`, [crew, user.user_id]);
    await requireActiveCrewMember(m, user, crew);
  }
  return resource.service_area_id;
}

export async function materialOrder(m, user, id) {
  const areas = await authorize(m, user, 'progress');
  const order = await get(m, user, areas, id, true);
  if (order.status !== 'In Progress') fail(409);
  await resources(m, user, areas, order.asset_id, order.crew_id, order, false);
  return order;
}

export function permitOperation(user, id, expected, action, body) {
  return db.transaction(async m => {
    const role = action === 'request' ? planner : action === 'activate' ? field : 'Supervisor';
    const key = action === 'activate' ? 'work_orders.progress' :
      action === 'request' ? 'safety_permits.request' : 'safety_permits.review';
    if (user.role.role_name !== role || !await hasRoleGrant(m, user.user_id, 'work_orders.read', role, true) ||
        !await hasRoleGrant(m, user.user_id, key, role, true)) fail(403);
    const areas = await authorize(m, user, 'read');
    const order = await get(m, user, areas, id, true);
    if (expected !== '"' + order.version + '"') fail(409);
    if (action === 'activate') {
      if (!order.permit_required || order.status !== 'In Progress') fail(409);
      await resources(m, user, areas, order.asset_id, order.crew_id, order, false);
      await verifyExecution(m, user, order, action, body.permit_id);
    } else {
      await changePermit(m, user, order, action, body);
    }
  });
}

export async function writeOrder(user, action, id, expected, data, manager = db) {
  try {
    return await manager.transaction(async m => {
      const areas = await authorize(m, user, action);
      const before = id ? await get(m, user, areas, id, true) : null;
      if (before && expected !== '"' + before.version + '"') fail(409);
      const planning = action === 'create' || action === 'update';
      if (before && before.status !== (planning || action === 'start' ? 'Scheduled' : 'In Progress')) fail(409);
      const crew = data.crew_id ?? before.crew_id;
      const asset = data.asset_id ?? before.asset_id;
      const area = await resources(m, user, areas, asset, crew, before, planning);
      let saved;
      if (planning) {
        const params = [crew, data.priority, data.scheduled_start, data.scheduled_end];
        if (before) {
          if (before.permit_required) {
            const live = await currentPermit(m, before);
            if (live) await endPermit(m, user, live, live.expired ? 'Expired' : 'Cancelled',
              live.expired ? 'expire' : 'cancel', 'Schedule updated');
          }
          [saved] = await m.query(`WITH changed AS (UPDATE work_orders SET crew_id=$1,priority=$2,
            scheduled_start=$3,scheduled_end=$4,version=version+1 WHERE work_order_id=$5 AND version=$6
            RETURNING work_order_id) SELECT * FROM changed`, [...params, id, before.version]);
        } else {
          [saved] = await m.query(`INSERT INTO work_orders(crew_id,priority,scheduled_start,scheduled_end,
            asset_id,service_area_id,title,instructions,permit_required,created_by)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING work_order_id`,
          [...params, asset, area, data.title, data.instructions, data.permit_required, user.user_id]);
        }
      } else {
        if (!before.permit_required && data.permit_id) fail();
        const permit = before.permit_required && await verifyExecution(m, user, before, action, data.permit_id);
        const [{ now }] = await m.query('SELECT clock_timestamp() AS now');
        if (action === 'start' && (now < before.scheduled_start || now >= before.scheduled_end)) fail(409);
        if (action === 'progress' && data.progress <= before.progress) fail(409);
        const done = action === 'complete';
        [saved] = await m.query(`WITH changed AS (UPDATE work_orders SET status=$1,progress=$2,
          started_at=coalesce(started_at,$3),completed_at=$4,version=version+1
          WHERE work_order_id=$5 AND version=$6 RETURNING work_order_id) SELECT * FROM changed`,
        [done ? 'Completed' : 'In Progress', data.progress ?? 0, now, done ? now : null, id, before.version]);
        if (done && permit) await endPermit(m, user, permit, 'Closed', 'close', null);
      }
      if (!saved) fail(409);
      const order = await get(m, user, areas, saved.work_order_id);
      await m.query(`INSERT INTO work_order_history(work_order_id,version,actor_id,action,note,snapshot)
        VALUES ($1,$2,$3,$4,$5,$6)`, [order.work_order_id, order.version, user.user_id, action, data.note ?? null, order]);
      await writeAudit(m, { actorId: user.user_id, action: 'work_orders.' + action, workOrderId: order.work_order_id });
      if (planning && before?.crew_id !== order.crew_id) await notifyOrder(m,order);
      return order;
    });
  } catch (error) {
    if (error.constraint === 'work_order_permit_guard') fail(403);
    if (['23P01','23505','40P01'].includes(error.code)) fail(409);
    throw error;
  }
}
