import db from '../config/data-source.js';
import { outageScopes } from '../config/outage-scopes.js';
import { workAreas } from '../config/work-order-scopes.js';
import { directoryAccess, reportedOutages } from './outage-authorization.service.js';
import { memberAttempts, assignmentPanel } from './assignment-access.service.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { orderScope } from './work-order.service.js';
import { inspectionScope, inspectionVisibility } from './inspection.service.js';
import { planScope } from './maintenance.service.js';

export const local = column => `(${column} AT TIME ZONE 'Asia/Karachi')::date`;
const range = column => `${column} BETWEEN coalesce($2::date,'-infinity') AND coalesce($3::date,'infinity')`;
export const today = local('now()');

// A missing module grant or scope hides that section. Propagate database failures.
async function allowed(resolve) {
  try { return await resolve(); }
  catch (error) {
    if (error.status !== 403) throw error;
    return null;
  }
}

export const restorationMinutes = `CASE WHEN current_status IN ('Restored','Closed')
  AND actual_restoration_at BETWEEN reported_at AND now()
  THEN extract(epoch FROM actual_restoration_at-reported_at)/60 END`;
export const overdueOrder = "w.status<>'Completed' AND w.scheduled_end<now()";
export const average = column => `round(avg(${column}),1)::float8`;
export const assetSource = `FROM assets a JOIN zones z USING(zone_id) JOIN service_areas s USING(service_area_id)
  WHERE z.is_active AND s.is_active AND a.archived_at IS NULL AND a.asset_status<>'archived'
  AND s.service_area_id=ANY($1::bigint[])`;

export function assetAreas(user) {
  const role = user.role.role_name;
  if (!['Maintenance Planner','Supervisor','Dispatcher','Administrator'].includes(role)) return [];
  return (role === 'Dispatcher' ? outageScopes.get(user.user_id)?.areas : workAreas.get(user.user_id)) ?? [];
}

export async function outageIds(m,user) {
  // Administrator directory access does not grant operational analytics.
  if (user.role.role_name === 'Administrator') return null;
  const access = await allowed(() => directoryAccess(user,reportedOutages));
  return access && access.resolveOutageIds(m,access.authorizeList(user).scope);
}

export async function assignmentScope(m,user,ids) {
  if (user.role.role_name === 'Dispatcher') {
    return { column:'c.home_service_area_id', values:outageScopes.get(user.user_id).areas };
  }
  return { column:'a.crew_assignment_id', values:(await memberAttempts(m,user,ids)).map(a => a.crew_assignment_id) };
}

async function operations(m,user,data,can,dates) {
  const role = user.role.role_name;
  const ids = await outageIds(m,user);
  if (!ids) return;
  const params = [ids,...dates];
  const reported = local('reported_at');
  const source = `FROM outages WHERE outage_id=ANY($1::bigint[]) AND archived_at IS NULL AND ${range(reported)}`;
  const [summary] = await m.query(`SELECT count(*)::int AS total,
    count(*) FILTER (WHERE current_status NOT IN ('Restored','Closed','Cancelled'))::int AS active,
    count(*) FILTER (WHERE current_status='Reported')::int AS reported,
    count(*) FILTER (WHERE current_status='Restored')::int AS restored,
    count(*) FILTER (WHERE current_status='Closed')::int AS closed,
    ${average(restorationMinutes)}
      AS average_restoration_minutes ${source}`,params);
  summary.trend = await m.query(`WITH days AS (
    SELECT coalesce($3::date,${today}) - n AS day FROM generate_series(0,13) n
  ), reports AS (SELECT ${reported} AS day,count(*)::int AS reports ${source} GROUP BY 1)
    SELECT to_char(days.day,'YYYY-MM-DD') AS date,coalesce(reports.reports,0) AS count
    FROM days LEFT JOIN reports USING(day) WHERE ${range('days.day')} ORDER BY days.day`,params);
  data.outages = summary;
  if (!['Dispatcher','Field Technician'].includes(role) || !await can('assignments.read')) return;
  const dispatch = role === 'Dispatcher';
  const scope = await assignmentScope(m,user,ids);
  [data.assignments] = await m.query(`SELECT count(*)::int AS active,
    count(*) FILTER (WHERE assignment_status='Pending')::int AS pending
    FROM crew_assignments a JOIN crews c USING(crew_id)
    WHERE outage_id=ANY($1::bigint[]) AND assignment_status IN ('Pending','Accepted')
    AND ${range(local('assigned_at'))}
    AND ${scope.column}=ANY($4::bigint[])`,[...params,scope.values]);
  if (dispatch && await can('outages.assign_crew') && await can('crews.read')) {
    const [waiting] = await m.query(`SELECT outage_id ${source} AND current_status='Awaiting Crew' LIMIT 1`,params);
    if (waiting) data.assignments.available = (await assignmentPanel(m,user,waiting.outage_id)).crews.length;
  }
}

export function dashboard(user,from,to) {
  return db.transaction('REPEATABLE READ',async m => {
    const uid = user.user_id;
    const role = user.role.role_name;
    const dates = [from ?? null,to ?? null];
    const can = async key => user.permissions.includes(key) && hasRoleGrant(m,uid,key,role);
    const data = {};
    [data.notifications] = await m.query(`SELECT count(*) FILTER (WHERE read_at IS NULL)::int AS unread,
      count(*)::int AS total FROM notifications WHERE recipient_user_id=$1 AND ${range(local('created_at'))}`,[uid,...dates]);
    if (await can('outages.read')) await operations(m,user,data,can,dates);

    if (await can('work_orders.read')) {
      const orders = await allowed(() => orderScope(m,user));
      if (orders) [data.orders] = await m.query(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE w.status='Scheduled')::int AS pending,
        count(*) FILTER (WHERE w.status='In Progress')::int AS in_progress,
        count(*) FILTER (WHERE w.status='Completed')::int AS completed,
        count(*) FILTER (WHERE ${overdueOrder})::int AS overdue
        ${orders.sql} AND ${range(local('w.scheduled_start'))}`,[orders.parameter,...dates]);
    }
    if (await can('inspections.read')) {
      const auth = await allowed(() => inspectionScope(m,user));
      if (auth) {
        const [where,value] = inspectionVisibility(auth);
        [data.inspections] = await m.query(`WITH inspections AS (
          SELECT i.inspection_id,i.status FROM asset_inspections i JOIN crews c USING(crew_id)
          WHERE ${where} AND ${range(local('i.scheduled_start'))})
          SELECT count(*)::int AS total,count(*) FILTER (WHERE status='Completed')::int AS completed,
          (SELECT count(*)::int FROM inspection_items JOIN inspections USING(inspection_id)
           WHERE status='Completed' AND result='Fail') AS failed_checks,
          (SELECT count(*)::int FROM inspection_items JOIN inspections USING(inspection_id)
           WHERE status='Completed' AND result='Pass') AS passed_checks FROM inspections`,[value,...dates]);
      }
    }
    if (await can('maintenance_plans.read')) {
      const plans = await allowed(() => planScope(m,user));
      if (plans) [data.plans] = await m.query(`SELECT
        count(*) FILTER (WHERE p.next_due<${today})::int AS overdue,
        count(*) FILTER (WHERE p.next_due=${today})::int AS today,
        count(*) FILTER (WHERE p.next_due>${today})::int AS upcoming
        ${plans.from} AND p.status='Active' AND ${range('p.next_due')}`,[plans.param,...dates]);
    }
    const areas = assetAreas(user);
    if (areas.length && await can('assets.read')) {
      [data.assets] = await m.query(`SELECT count(*)::int AS total,count(condition_score)::int AS scored,
        ${average('condition_score')} AS average_score ${assetSource}`,[areas]);
    }
    if (role === 'Administrator' && await can('users.read')) {
      [data.accounts] = await m.query(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE is_active AND account_status='active')::int AS active
        FROM users WHERE archived_at IS NULL`);
    }
    return data;
  });
}
