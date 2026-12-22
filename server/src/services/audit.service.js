import { isValidId } from '../utils/id.js';

// Only IDs and a known action cross this boundary. PostgreSQL supplies the timestamp.
export const auditActions = Object.freeze(['shifts.schedule', 'shifts.cancel', 'handovers.draft',
    'handovers.submit', 'handovers.acknowledge', 'sla.configure', 'inventory.register', 'inventory.consume', 'inventory.replenish',
    'safety_permits.request', 'safety_permits.approve', 'safety_permits.reject',
    'safety_permits.revoke', 'safety_permits.expire', 'safety_permits.cancel',
    'safety_permits.activate', 'safety_permits.close', 'outages.create', 'users.create', 'users.update', 'users.assign_role',
    'outages.submit_report', 'outages.start_review', 'outages.classify',
    'outages.update_priority_severity', 'outages.associate_zone', 'outages.associate_asset',
    'outages.queue_crew', 'assignments.assign', 'assignments.reassign',
    'assignments.accept', 'assignments.reject', 'assignments.withdraw',
    'assignments.start_response', 'diagnoses.create', 'diagnoses.root_cause',
    'diagnoses.start_repair', 'diagnoses.repair_activity',
    'restorations.submit', 'restorations.approve', 'restorations.reject', 'outages.close', 'assignments.complete',
    'work_orders.create', 'work_orders.update', 'work_orders.start', 'work_orders.progress', 'work_orders.complete',
    'inspections.schedule', 'inspections.start', 'inspections.complete', 'inspections.corrective',
    'maintenance_plans.create', 'maintenance_plans.update', 'maintenance_plans.activate',
    'maintenance_plans.pause', 'maintenance_plans.generate',
    'reports.outages.export', 'reports.crews.export', 'reports.assets.export',
    'reports.inspections.export', 'reports.orders.export', 'reports.maintenance.export',
    'crews.create', 'crews.update', 'crews.deactivate', 'crews.add_member', 'crews.end_member',
    'crews.assign_leader', 'crews.create_profile',
    'registration.approve', 'registration.reject', 'registration.revoke', 'registration.complete',
    'assets.create', 'assets.update', 'assets.archive']);

export async function writeAudit(manager, event) {
  if (!auditActions.includes(event?.action)) {
    throw new TypeError('Invalid transactional audit event.');
  }
  const target = event.action.startsWith('outages.') ? event.outageId
    : event.action.startsWith('assignments.') ? event.assignmentId
    : event.action.startsWith('restorations.') ? event.submissionId
    : event.action.startsWith('diagnoses.') ? event.diagnosisId
    : event.action.startsWith('shifts.') ? event.shiftId
    : event.action.startsWith('handovers.') ? event.handoverId
    : event.action === 'sla.configure' ? event.policyId
    : event.action.startsWith('inventory.') ? event.itemId
    : event.action.startsWith('safety_permits.') ? event.permitId
    : event.action.startsWith('work_orders.') ? event.workOrderId
    : event.action.startsWith('inspections.') ? event.inspectionId
    : event.action.startsWith('maintenance_plans.') ? event.planId
    : event.action.startsWith('reports.') ? event.actorId
    : event.action === 'crews.create_profile' ? event.userId
    : event.action.startsWith('crews.') ? event.crewId
    : event.action.startsWith('registration.') ? event.requestId
    : event.action.startsWith('assets.') ? event.assetId : event.userId;
  if (!manager?.queryRunner?.isTransactionActive || !isValidId(event?.actorId) || !isValidId(target)) {
    throw new TypeError('Invalid transactional audit event.');
  }
  const rows = await manager.query(
    'INSERT INTO audit_logs (actor_id, action, target_id) VALUES ($1, $2, $3) RETURNING audit_id',
    [event.actorId, event.action, target],
  );
  if (rows.length !== 1 || !isValidId(rows[0].audit_id)) throw new Error('Audit insert failed.');
  return true;
}
