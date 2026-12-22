import { outageIds, assignmentScope } from './dashboard.service.js';
import { orderScope } from './work-order.service.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { fail } from '../validators/work-order.validator.js';

// Resolve each employee independently. Shift membership never supplies a business grant.
async function visible(m, employee, pending) {
  const user = { user_id: employee.user_id, role: { role_name: employee.role_name }, permissions: [] };
  for (const key of ['outages.read', 'assignments.read', 'work_orders.read']) {
    if (await hasRoleGrant(m, user.user_id, key, employee.role_name, true)) user.permissions.push(key);
  }
  const items = [];
  const ids = user.permissions.includes('outages.read') && await outageIds(m, user);
  if (ids?.length) {
    const outages = await m.query(`SELECT o.outage_id,o.outage_reference AS label,o.current_status AS status,
      (SELECT json_agg(json_build_object('milestone',milestone,'deadline',deadline,'completed_at',completed_at,
        'breach_detected_at',breach_detected_at) ORDER BY milestone) FROM sla_tracking t
        WHERE t.outage_id=o.outage_id) AS deadlines
      FROM outages o WHERE o.outage_id=ANY($1::bigint[]) AND o.archived_at IS NULL
      AND (NOT $2 OR o.current_status NOT IN ('Restored','Closed','Cancelled'))`, [ids, pending]);
    items.push(...outages);
    if (['Dispatcher','Field Technician'].includes(employee.role_name) && user.permissions.includes('assignments.read')) {
      const scope = await assignmentScope(m, user, ids);
      items.push(...await m.query(`SELECT a.crew_assignment_id,c.crew_name AS label,a.assignment_status AS status,
        a.outage_id AS parent_id FROM crew_assignments a JOIN crews c USING(crew_id)
        WHERE a.outage_id=ANY($1::bigint[]) AND ${scope.column}=ANY($2::bigint[])
        AND (NOT $3 OR a.assignment_status IN ('Pending','Accepted'))`,
      [outages.map(row => row.outage_id), scope.values, pending]));
    }
  }
  if (user.permissions.includes('work_orders.read')) {
    try {
      const { sql, parameter } = await orderScope(m, user);
      items.push(...await m.query(`SELECT w.work_order_id,w.title AS label,w.status,w.permit_required,
        (SELECT json_build_object('status',CASE WHEN p.status IN ('Active','Approved','Submitted')
          AND p.valid_until<=now() THEN 'Expired' ELSE p.status END,
          'valid_from',p.valid_from,'valid_until',p.valid_until) FROM safety_permits p
          WHERE p.work_order_id=w.work_order_id ORDER BY p.permit_id DESC LIMIT 1) AS permit
        ${sql} AND (NOT $2 OR w.status<>'Completed')`, [parameter, pending]));
    } catch (error) {
      if (error.status !== 403) throw error;
    }
  }
  return new Map(items.map(row => [itemKey(row), row]));
}

export const kinds = ['outage_id','crew_assignment_id','work_order_id'];
export function itemKey(row) {
  const kind = kinds.find(key => row[key]);
  if (!kind) fail();
  return kind + ':' + row[kind];
}

export async function sharedItems(m, pair, pending) {
  const outgoing = await visible(m, pair.outgoing, pending);
  const incoming = await visible(m, pair.incoming, pending);
  return new Map([...outgoing].filter(([key]) => incoming.has(key)));
}
