import db from '../config/data-source.js';
import { outageScopes } from '../config/outage-scopes.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { assetAreas, assetSource, assignmentScope, average, local, outageIds,
  overdueOrder, restorationMinutes, today } from './dashboard.service.js';
import { orderScope } from './work-order.service.js';
import { inspectionScope, inspectionVisibility } from './inspection.service.js';
import { planScope } from './maintenance.service.js';
import { writeAudit } from './audit.service.js';
import { isValidId } from '../utils/id.js';
import { outageStatuses } from '../database/entities/outage.entity.js';
import { assignmentStatuses } from '../database/entities/crew-assignment.entity.js';

const names = values => values.replaceAll("'","").split(',').map(value => value.trim());
const types = new Map([
  ['outages', ['Outage frequency and restoration',names(outageStatuses),'Reported']],
  ['crews',['Crew performance and assignment history',names(assignmentStatuses),'Assigned']],
  ['assets',['Asset condition',['active','inactive','under_maintenance'],'']],
  ['inspections',['Inspection findings',['Scheduled','In Progress','Completed'],'Scheduled']],
  ['orders',['Work orders',['Scheduled','In Progress','Completed'],'Scheduled']],
  ['maintenance',['Preventive maintenance compliance',['Upcoming','Due today','Overdue','On time','Late'],'Due']],
]);

function fail(status=400) {
  throw Object.assign(new Error('Report unavailable.'),{status});
}

async function available(m,user) {
  const role = user.role.role_name;
  const can = key => user.permissions.includes(key) && hasRoleGrant(m,user.user_id,key,role);
  const reports = [];
  const scoped = role === 'Consumer-Service Agent' || outageScopes.get(user.user_id)?.outages.length;
  if (scoped && ['Consumer-Service Agent','Dispatcher','Supervisor','Field Technician'].includes(role) &&
      await can('outages.read') && (!['Supervisor','Field Technician'].includes(role) || await can('assignments.read'))) {
    reports.push('outages');
    if (['Dispatcher','Field Technician'].includes(role) && await can('assignments.read')) reports.push('crews');
  }
  if (assetAreas(user).length && await can('assets.read')) reports.push('assets');
  for (const [type,resolve] of [['inspections',inspectionScope],['orders',orderScope],['maintenance',planScope]]) {
    try {
      const scope = await resolve(m,user);
      if (type !== 'maintenance' || (await scope.grant('work_orders.read') && reports.includes('orders'))) reports.push(type);
    } catch (error) {
      if (error.status !== 403) throw error;
    }
  }
  return reports;
}

export function catalog(user) {
  return db.transaction('REPEATABLE READ',async m => (await available(m,user)).map(type => {
    const [title,statuses,date] = types.get(type);
    return {type,title,statuses,date};
  }));
}

const count = where => `count(*) FILTER (WHERE ${where})::int`;
const noArea = 'NULL::bigint AS area_id,NULL::text AS area';

async function source(m,user,type) {
  if (type === 'outages' || type === 'crews') {
    const ids = await outageIds(m,user);
    if (!ids) fail(403);
    if (type === 'outages') return {
      params:[ids], columns:['reference','day','status','restoration_minutes'],
      sql:`SELECT outage_id AS key,outage_reference AS reference,${local('reported_at')} AS day,
        current_status AS status,${restorationMinutes} AS duration,${noArea}
        FROM outages WHERE outage_id=ANY($1::bigint[]) AND archived_at IS NULL`,
      project:'reference,day::text,status,round(duration,1)::float8 AS restoration_minutes',
      stats:`${average('duration')} AS average_restoration_minutes,count(duration)::int AS measured,
        count(DISTINCT day)::int AS days_with_reports`,
    };
    const scope = await assignmentScope(m,user,ids);
    return {
      params:[ids,scope.values], columns:['assignment','crew','day','status','response_minutes','crew_average_minutes','crew_completed','history'],
      sql:`SELECT a.crew_assignment_id AS key,c.crew_code AS crew,${local('a.assigned_at')} AS day,
        a.assignment_status AS status,c.home_service_area_id AS area_id,s.area_name AS area,
        CASE WHEN a.responded_at>=a.assigned_at THEN extract(epoch FROM a.responded_at-a.assigned_at)/60 END AS duration
        FROM crew_assignments a JOIN crews c USING(crew_id) JOIN service_areas s ON s.service_area_id=c.home_service_area_id
        WHERE a.outage_id=ANY($1::bigint[]) AND ${scope.column}=ANY($2::bigint[])`,
      project:`key AS assignment,crew,day::text,status,round(duration,1)::float8 AS response_minutes,
        round(avg(duration) OVER (PARTITION BY crew),1)::float8 AS crew_average_minutes,
        count(*) FILTER (WHERE status='Completed') OVER (PARTITION BY crew)::int AS crew_completed,
        (SELECT string_agg(to_status || ' ' || to_char(acted_at AT TIME ZONE 'Asia/Karachi','YYYY-MM-DD HH24:MI'),
          ' / ' ORDER BY acted_at,assignment_history_id) FROM assignment_history WHERE crew_assignment_id=key) AS history`,
      stats:`${average('duration')} AS average_response_minutes,${count("status='Completed'")} AS completed,
        ${count("status='Rejected'")} AS rejected`,
    };
  }
  if (type === 'assets') return {
    params:[assetAreas(user)], columns:['asset','area','status','condition_label','score'],
    sql:`SELECT a.asset_id AS key,a.asset_tag AS asset,s.service_area_id AS area_id,s.area_name AS area,
      NULL::date AS day,a.asset_status AS status,a.condition_label,a.condition_score AS score ${assetSource}`,
    project:'asset,area,status,condition_label,score',
    stats:`${average('score')} AS average_score,count(score)::int AS scored`,
  };
  if (type === 'inspections') {
    const [where,value] = inspectionVisibility(await inspectionScope(m,user));
    return {
      params:[value],columns:['inspection','asset','area','day','status','score','passed','findings'],
      sql:`SELECT i.inspection_id AS key,a.asset_tag AS asset,i.service_area_id AS area_id,s.area_name AS area,
        ${local('i.scheduled_start')} AS day,i.status,i.condition_score AS score,
        checks.passed,checks.findings FROM asset_inspections i JOIN crews c USING(crew_id)
        JOIN assets a USING(asset_id) JOIN service_areas s ON s.service_area_id=i.service_area_id
        CROSS JOIN LATERAL (SELECT ${count("result='Fail'")} AS findings,${count("result='Pass'")} AS passed
          FROM inspection_items x WHERE x.inspection_id=i.inspection_id AND i.status='Completed') checks WHERE ${where}`,
      project:'key AS inspection,asset,area,day::text,status,score,passed,findings',
      stats:'coalesce(sum(findings),0)::int AS failed_checks,coalesce(sum(passed),0)::int AS passed_checks',
    };
  }
  const orders = await orderScope(m,user);
  if (type === 'orders') return {
    params:[orders.parameter],columns:['work_order','asset','area','day','status','overdue','completed'],
    sql:`SELECT w.work_order_id AS key,a.asset_tag AS asset,w.service_area_id AS area_id,s.area_name AS area,
      ${local('w.scheduled_start')} AS day,w.status,(${overdueOrder}) AS overdue,
      ${local('w.completed_at')}::text AS completed ${orders.sql}`,
    project:'key AS work_order,asset,area,day::text,status,overdue,completed',
    stats:`${count("status='Completed'")} AS completed,${count("status='Scheduled'")} AS pending,
      ${count('overdue')} AS overdue`,
  };
  // Each generation consumes one due date. The active next date has no order yet.
  const plans = await planScope(m,user);
  return {
    params:[plans.param,orders.parameter],columns:['plan','asset','area','day','status','work_order','completed'],
    sql:`WITH plans AS (SELECT p.plan_id AS key,a.asset_tag AS asset,s.service_area_id AS area_id,
      s.area_name AS area,p.next_due,p.status ${plans.from}),
      visible_orders AS (SELECT w.work_order_id,${local('w.completed_at')} AS completed ${orders.sql.replaceAll('$1','$2')}),
      due AS (SELECT key,asset,area_id,area,next_due AS day,NULL::bigint AS work_order,NULL::date AS completed
        FROM plans WHERE status='Active' UNION ALL
        SELECT key,asset,area_id,area,o.due_date,w.work_order_id,w.completed FROM plans
        JOIN maintenance_occurrences o ON o.plan_id=key JOIN visible_orders w USING(work_order_id))
      SELECT *,CASE WHEN completed<=day THEN 'On time' WHEN completed>day THEN 'Late'
        WHEN day<${today} THEN 'Overdue' WHEN day=${today} THEN 'Due today' ELSE 'Upcoming' END AS status FROM due`,
    project:'key AS plan,asset,area,day::text,status,work_order,completed::text',
    stats:`${count("status='On time'")} AS on_time,${count("status='Overdue'")} AS overdue,
      round(100.0 * count(*) FILTER (WHERE status='On time') /
        nullif(count(*) FILTER (WHERE status IN ('On time','Late','Overdue')),0),1)::float8 AS compliance_percent`,
  };
}

export function csvCell(value) {
  const text = String(value ?? '');
  const safe = /^[\s\p{Cc}\p{Cf}]*[=+@\-\uff1d\uff0b\uff20\uff0d]/u.test(text) || /^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"','""') + '"';
}

export function report(user,type,query,download=false) {
  if (!types.has(type)) fail(404);
  const {from,to,status,area,page='1'} = query;
  const [,statuses,date] = types.get(type);
  const valid = v => typeof v==='string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(v) &&
    Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10)===v;
  if (Object.keys(query).some(k=>!['from','to','status','area','page'].includes(k)) ||
      ((from!==undefined || to!==undefined) && (!date || !valid(from) || !valid(to) || from>to)) ||
      (status!==undefined && !statuses.includes(status)) || (area!==undefined && (type==='outages' || !isValidId(area))) ||
      typeof page!=='string' || !/^[1-9]\d{0,5}$/.test(page) || (download && query.page!==undefined)) fail();
  return db.transaction('REPEATABLE READ',async m => {
    if (!(await available(m,user)).includes(type)) fail(403);
    const {sql,params,columns,project,stats} = await source(m,user,type);
    const areas = !download && type!=='outages' ? await m.query(
      `SELECT DISTINCT area_id,area FROM (${sql}) permitted WHERE area_id IS NOT NULL ORDER BY area,area_id`,params) : [];
    const clauses = [];
    for (const [key,value] of [['day >=',from],['day <=',to],['status =',status],['area_id =',area]]) {
      if (value!==undefined) clauses.push(key+' $'+params.push(value));
    }
    const filtered = `FROM (${sql}) permitted WHERE ${clauses.join(' AND ') || 'TRUE'}`;
    const [summary] = await m.query(`SELECT count(*)::int AS total,${stats} ${filtered}`,params);
    if (download && summary.total>10000) fail(413);
    const rows = await m.query(`SELECT ${project} ${filtered} ORDER BY permitted.day DESC,key DESC
      LIMIT $${params.length+1} OFFSET $${params.length+2}`,[...params,download?10000:20,(Number(page)-1)*20]);
    if (download) {
      const csv = [columns,...rows.map(row=>columns.map(c=>row[c]))].map(row=>row.map(csvCell).join(',')).join('\r\n');
      await writeAudit(m,{action:'reports.'+type+'.export',actorId:user.user_id});
      return csv+'\r\n';
    }
    const distribution = await m.query(`SELECT status,count(*)::int AS count ${filtered} GROUP BY status ORDER BY status`,params);
    const frequency = type==='outages' ? await m.query(`SELECT day::text,count(*)::int AS count ${filtered}
      GROUP BY permitted.day ORDER BY permitted.day DESC LIMIT 14`,params) : [];
    return {rows,columns,summary,areas,distribution,frequency,page:Number(page),pages:Math.ceil(summary.total/20)};
  });
}
