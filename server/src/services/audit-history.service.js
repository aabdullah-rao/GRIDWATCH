import db from '../config/data-source.js';
import { auditActions } from './audit.service.js';
import { isValidId } from '../utils/id.js';

function resource(action) {
  if (action === 'crews.create_profile') return 'users';
  return action.split('.')[0];
}

// Describe the recorded action only. The audit schema has no field-level snapshots.
const descriptions = {
  create: 'Record created', update: 'Record updated', archive: 'Record archived',
  assign_role: 'Employee role assigned', submit_report: 'Report submitted',
  start_review: 'Review started', classify: 'Outage classified',
  update_priority_severity: 'Priority or severity updated', associate_zone: 'Zone linked',
  associate_asset: 'Asset linked', queue_crew: 'Queued for crew assignment',
  assign: 'Crew assigned', reassign: 'Crew reassigned', accept: 'Assignment accepted',
  reject: 'Request rejected', withdraw: 'Assignment withdrawn', start_response: 'Field response started',
  root_cause: 'Root cause selected', start_repair: 'Repair started', repair_activity: 'Repair activity recorded',
  submit: 'Restoration submitted', approve: 'Request approved', close: 'Outage closed',
  complete: 'Marked complete', start: 'Work started', progress: 'Progress recorded',
  schedule: 'Inspection scheduled', corrective: 'Corrective work order generated',
  activate: 'Plan activated', pause: 'Plan paused', generate: 'Scheduled work order generated',
  deactivate: 'Crew deactivated', add_member: 'Member added', end_member: 'Membership ended',
  assign_leader: 'Crew leader appointed', create_profile: 'Technician profile created',
  revoke: 'Invitation revoked',
};

function summary(action) {
  const [module, operation] = action.split('.');
  if (module === 'sla') return 'SLA policy published';
  if (module === 'inventory') return 'Stock operation: ' + operation;
  if (module === 'safety_permits') return 'Permit operation: ' + operation;
  if (module === 'reports') return 'Report exported: ' + operation;
  if (action === 'assignments.reject') return 'Assignment rejected';
  return descriptions[operation] ?? 'Operation recorded';
}

function validDate(value) {
  if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().startsWith(value);
}

const fields = ['from', 'to', 'actor', 'actor_id', 'action', 'resource', 'target_id', 'page', 'limit'];
const resources = [...new Set(auditActions.map(resource))].sort();

export async function listAudit(query) {
  if (Object.entries(query).some(([key, value]) => !fields.includes(key) ||
    typeof value !== 'string' || !value.trim() || value.length > 120 || value.includes('\0'))) return null;
  const { from, to, actor, actor_id, action, target_id, page = '1', limit = '20' } = query;
  if (!/^[1-9]\d{0,6}$/.test(page) || !/^[1-9]\d?$|^100$/.test(limit) ||
      (from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to) ||
      (actor_id && !isValidId(actor_id)) || (target_id && !isValidId(target_id)) ||
      (action && !auditActions.includes(action)) || (query.resource && !resources.includes(query.resource))) return null;

  // Never project unknown events or dereference protected business records.
  const values = [auditActions.filter(key => (!action || action === key) &&
    (!query.resource || resource(key) === query.resource))];
  const clauses = ['a.action = ANY($1::text[])'];
  function add(value, sql) {
    if (value) clauses.push(sql.replace('?', '$' + values.push(value)));
  }
  add(actor, 'strpos(lower(u.full_name), lower(?::text)) > 0');
  add(actor_id, 'a.actor_id = ?');
  add(target_id, 'a.target_id = ?');
  add(from, "a.occurred_at >= (?::date::timestamp AT TIME ZONE 'UTC')");
  add(to, "a.occurred_at < ((?::date + 1)::timestamp AT TIME ZONE 'UTC')");
  const source = ' FROM audit_logs a JOIN users u ON u.user_id = a.actor_id WHERE ' + clauses.join(' AND ');
  return db.transaction('REPEATABLE READ', async manager => {
    const [{ total }] = await manager.query('SELECT count(*) AS total' + source, values);
    const rows = await manager.query(
      'SELECT a.audit_id, a.occurred_at, a.actor_id, u.full_name AS actor_name, a.action, a.target_id' +
      source + ' ORDER BY a.occurred_at DESC, a.audit_id DESC LIMIT $' + (values.length + 1) +
      ' OFFSET $' + (values.length + 2), [...values, Number(limit), (page - 1) * limit]);
    const events = rows.map(row => ({
      audit_id: row.audit_id, occurred_at: row.occurred_at, actor_id: row.actor_id,
      actor_name: row.actor_name, action: row.action, resource: resource(row.action),
      target_id: row.action.startsWith('reports.') ? null : row.target_id,
      summary: summary(row.action),
    }));
    return { data: { events, actions: auditActions, resources },
      meta: { page: Number(page), limit: Number(limit), total: Number(total), totalPages: Math.ceil(total / limit) } };
  });
}
