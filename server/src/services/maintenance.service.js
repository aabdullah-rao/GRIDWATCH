import db from '../config/data-source.js';
import { workAreas } from '../config/work-order-scopes.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { writeAudit } from './audit.service.js';
import { membership, writeOrder } from './work-order.service.js';
import { fail, validateOrder } from '../validators/work-order.validator.js';
import { advance } from '../validators/maintenance.validator.js';

const today = "(statement_timestamp() AT TIME ZONE 'Asia/Karachi')::date";
const due = `CASE WHEN p.status='Paused' THEN 'Paused' WHEN p.next_due<${today} THEN 'Overdue'
  WHEN p.next_due=${today} THEN 'Today' ELSE 'Upcoming' END`;
const assets = 'assets a JOIN zones z USING(zone_id) JOIN service_areas s USING(service_area_id)';
const active = "a.asset_status='active' AND a.archived_at IS NULL AND z.is_active AND s.is_active";
const columns = `p.plan_id,p.version,p.title,p.asset_id,p.frequency,p.next_due::text,p.status,p.priority,
  p.permit_required,p.instructions,p.service_area_id,p.anchor_day,a.asset_name,a.asset_tag,s.area_name,${due} AS due`;
const crewOrders = 'maintenance_occurrences o JOIN work_orders w USING(work_order_id) JOIN crews c USING(crew_id)';

export class MaintenanceScopeRequired extends Error {
  status = 403;
}

async function scope(m,user,action) {
  const role = user.role.role_name;
  const tech = role === 'Field Technician';
  const lock = !!action && action !== 'options';
  const grant = key => hasRoleGrant(m,user.user_id,key,role,lock);
  if (!await grant('maintenance_plans.read') || !await grant('assets.read')) fail(403);
  if (action) {
    if (!['Maintenance Planner','Administrator'].includes(role) ||
        !await grant(['create','options'].includes(action) ? 'maintenance_plans.create' : 'maintenance_plans.update')) fail(403);
    if (action === 'generate' && (role !== 'Maintenance Planner' || !await grant('work_orders.create'))) fail(403);
  }
  const areas = workAreas.get(user.user_id) ?? [];
  if (tech ? !await grant('work_orders.read') :
    !['Administrator','Dispatcher','Supervisor','Maintenance Planner'].includes(role)) fail(403);
  if (!tech && !areas.length) throw new MaintenanceScopeRequired();
  const filter = tech ? `EXISTS (SELECT 1 FROM ${crewOrders} WHERE o.plan_id=p.plan_id AND ${membership})`
    : 'p.service_area_id=ANY($1::bigint[])';
  return { tech, grant, param: tech ? user.user_id : areas,
    from: `FROM ${assets} JOIN maintenance_plans p ON p.asset_id=a.asset_id
      AND p.service_area_id=s.service_area_id WHERE ${filter}` };
}

export function readPlans(user, query, id) {
  return db.transaction('REPEATABLE READ', async m => {
    const options = !query && !id;
    const { tech, grant, param, from } = await scope(m,user,options ? 'options' : null);
    if (options) {
      return { data: { assets: await m.query(`SELECT a.asset_id,a.asset_tag,a.asset_name,s.service_area_id,s.area_name
        FROM ${assets} WHERE ${active} AND s.service_area_id=ANY($1::bigint[]) ORDER BY a.asset_tag`,[param]) } };
    }
    if (id) {
      const [data] = await m.query(`SELECT ${columns} ${from} AND p.plan_id=$2`,[param,id]);
      if (!data) fail(404);
      const orders = await grant('work_orders.read');
      data.history = await m.query(`SELECT o.version,o.action,o.due_date::text,o.occurred_at,o.snapshot
        ${orders ? ',w.work_order_id,w.status,w.completed_at' : ''}
        FROM ${tech ? crewOrders : 'maintenance_occurrences o LEFT JOIN work_orders w USING(work_order_id)'}
        WHERE ${tech ? membership + ' AND o.plan_id=$2' : 'o.plan_id=$1'} ORDER BY o.version DESC`,
      tech ? [param,id] : [id]);
      if (!tech && ['Maintenance Planner','Supervisor'].includes(user.role.role_name) && await grant('inspections.read')) {
        [data.inspection] = await m.query(`SELECT completed_at,condition_score,condition_label FROM asset_inspections
          WHERE asset_id=$1 AND service_area_id=$2 AND status='Completed' ORDER BY completed_at DESC LIMIT 1`,
        [data.asset_id,data.service_area_id]);
      }
      return { data };
    }
    const { search,status,priority,page,limit } = query;
    const sql = from + ` AND ($2='' OR p.status=$2) AND ($3='' OR p.priority=$3)
      AND ($4='' OR ${due}=$4) AND strpos(lower(concat_ws(' ',p.title,p.instructions,a.asset_tag,a.asset_name)),lower($5))>0`;
    const params = [param,status,priority,query.due,search];
    const [{total}] = await m.query('SELECT count(*)::int AS total ' + sql,params);
    const data = await m.query(`SELECT ${columns} ${sql} ORDER BY p.status,p.next_due,p.plan_id LIMIT $6 OFFSET $7`,
      [...params,limit,(page-1)*limit]);
    return { data, meta: { total,page,limit,totalPages: Math.ceil(total/limit) } };
  });
}

export async function changePlan(user,action,id,expected,input) {
  try {
    return await db.transaction(async m => {
      const { from,param } = await scope(m,user,action);
      let order, occurrence;
      if (!id) {
        const [asset] = await m.query(`SELECT s.service_area_id FROM ${assets} WHERE ${active}
          AND s.service_area_id=ANY($1::bigint[]) AND a.asset_id=$2 FOR SHARE OF a,z,s`,[param,input.asset_id]);
        if (!asset) fail(404);
        const [created] = await m.query(`INSERT INTO maintenance_plans(asset_id,service_area_id,title,instructions,
          frequency,anchor_day,next_due,priority,permit_required) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING plan_id`,
        [input.asset_id,asset.service_area_id,input.title,input.instructions,input.frequency,input.anchor_day,
          input.next_due,input.priority,input.permit_required]);
        id = created.plan_id;
      } else {
        const [p] = await m.query(`SELECT ${columns},(${active}) AS available ${from}
          AND p.plan_id=$2 FOR UPDATE OF p FOR SHARE OF a,z,s`,[param,id]);
        if (!p) fail(404);
        if (expected !== '"' + p.version + '"' || (!p.available && action !== 'pause')) fail(409);
        if (action === 'generate') {
          if (p.status !== 'Active' || input.due_date !== p.next_due) fail(409);
          occurrence = p.next_due;
          const { crew_id,scheduled_start,scheduled_end } = input;
          const next = advance(occurrence,p.frequency,p.anchor_day);
          order = await writeOrder(user,'create',null,null,validateOrder('create',{
            crew_id,scheduled_start,scheduled_end,asset_id:p.asset_id,priority:p.priority,
            title:p.title,instructions:p.instructions,permit_required:p.permit_required,
          }),m);
          p.next_due = next;
        } else if (action === 'update') {
          const prior = await m.query(`SELECT 1 FROM maintenance_occurrences WHERE plan_id=$1
            AND work_order_id IS NOT NULL AND due_date >= $2 LIMIT 1`,[id,input.next_due]);
          if (prior.length) fail(409);
          const anchor = p.next_due === input.next_due && p.frequency === input.frequency ? p.anchor_day : input.anchor_day;
          Object.assign(p,input,{ anchor_day: anchor });
        } else {
          const status = action === 'pause' ? 'Paused' : 'Active';
          if (p.status === status) fail(409);
          p.status = status;
        }
        await m.query(`UPDATE maintenance_plans SET title=$2,instructions=$3,frequency=$4,anchor_day=$5,
          next_due=$6,priority=$7,status=$8,version=version+1,updated_at=clock_timestamp() WHERE plan_id=$1`,
        [id,p.title,p.instructions,p.frequency,p.anchor_day,p.next_due,p.priority,p.status]);
      }
      const [plan] = await m.query(`SELECT ${columns} ${from} AND p.plan_id=$2`,[param,id]);
      await m.query(`INSERT INTO maintenance_occurrences(plan_id,version,due_date,action,actor_id,snapshot,work_order_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`,[id,plan.version,occurrence ?? plan.next_due,action,user.user_id,plan,order?.work_order_id ?? null]);
      await writeAudit(m,{ action: 'maintenance_plans.' + action, actorId:user.user_id, planId:id });
      return { ...plan, work_order_id: order?.work_order_id };
    });
  } catch (error) {
    if (['23505','40P01','40001'].includes(error.code)) fail(409);
    throw error;
  }
}

export { scope as planScope };
