const agent = 'Consumer-Service Agent';
const dispatcher = 'Dispatcher';
const technician = 'Field Technician';
const supervisor = 'Supervisor';
const planner = 'Maintenance Planner';
const admin = 'Administrator';

const everyone = [agent, dispatcher, technician, supervisor, planner, admin];
const assetManagers = [planner, admin];
const operators = [dispatcher, technician, supervisor, planner, admin];

// Each row defines the database metadata and proposed baseline grants together.
function permission(key, description, roles) {
  return Object.freeze({
    permission_key: key,
    module: key.split('.')[0],
    description,
    roles: Object.freeze(roles),
  });
}

export const permissions = Object.freeze([
  permission('service_areas.read', 'View service areas.', everyone),
  permission('service_areas.create', 'Create service areas.', [admin]),
  permission('service_areas.update', 'Update service areas.', [admin]),
  permission('service_areas.archive', 'Archive service areas.', [admin]),
  permission('assets.read', 'View assets.', everyone),
  permission('assets.create', 'Create assets.', assetManagers),
  permission('assets.update', 'Update assets.', assetManagers),
  permission('assets.archive', 'Archive assets.', assetManagers),
  permission('audit_logs.read', 'View sanitized audit history.', [admin]),
  permission('users.read', 'View users.', [admin]),
  permission('users.create', 'Create users.', [admin]),
  permission('users.update', 'Update users.', [admin]),
  permission('users.assign_role', 'Assign user roles.', [admin]),
  permission('outages.read', 'View relevant outages.', [agent, dispatcher, technician, supervisor, admin]),
  permission('outages.create', 'Report outages.', [agent]),
  permission('outages.submit_report', 'Submit outage reports.', [agent]),
  permission('outages.classify', 'Classify outages.', [dispatcher]),
  permission('outages.update_priority_severity', 'Update outage priority and severity.', [dispatcher]),
  permission('outages.associate_affected_resources', 'Associate affected resources with outages.', [agent, dispatcher]),
  permission('outages.cancel', 'Cancel eligible outages.', [dispatcher, supervisor]),
  permission('outages.assign_crew', 'Assign crews to outages.', [dispatcher]),
  permission('outages.diagnose', 'Diagnose assigned outages.', [technician]),
  permission('outages.repair', 'Record repairs for assigned outages.', [technician]),
  permission('outages.submit_restoration', 'Submit restoration for assigned outages.', [technician]),
  permission('outages.approve_restoration', 'Approve outage restoration.', [supervisor]),
  permission('outages.reject_restoration', 'Reject outage restoration.', [supervisor]),
  permission('outages.close', 'Close outages.', [supervisor]),
  permission('assignments.read', 'View relevant assignments.', operators),
  permission('assignments.accept', 'Accept assignments.', [technician]),
  permission('assignments.reject', 'Reject assignments.', [technician]),
  permission('assignments.withdraw', 'Withdraw assignments.', [dispatcher]),
  permission('crews.read', 'View relevant crews.', [dispatcher, supervisor, planner, admin]),
  permission('crews.create', 'Create field crews.', [admin]),
  permission('crews.update', 'Edit crews and home service areas.', [admin]),
  permission('crews.deactivate', 'Deactivate idle crews.', [admin]),
  permission('crews.manage_members', 'Manage dated crew membership and technician profiles.', [admin]),
  permission('crews.assign_leader', 'Appoint and replace crew leaders.', [admin]),
  permission('inspections.read', 'View scoped asset inspections and history.', [planner, supervisor, technician]),
  permission('inspections.schedule', 'Schedule asset inspections and define checklists.', [planner]),
  permission('inspections.perform', 'Perform assigned inspections and assess asset condition.', [technician]),
  permission('shifts.read', 'View participating shifts.', operators),
  permission('shifts.manage', 'Schedule eligible shift participants.', [admin]),
  permission('handovers.submit', 'Prepare and submit outgoing handovers.', [dispatcher, technician, supervisor, planner]),
  permission('handovers.acknowledge', 'Review and acknowledge incoming handovers.', [dispatcher, technician, supervisor, planner]),
  permission('sla.configure', 'Publish versioned outage SLA targets.', [admin]),
  permission('inventory.read', 'View scoped stock and movements.', [admin, technician]),
  permission('inventory.register', 'Register area stock items.', [admin]),
  permission('inventory.replenish', 'Replenish area stock.', [admin]),
  permission('inventory.consume', 'Record material use on assigned work.', [technician]),
  permission('safety_permits.request', 'Submit scoped work order permits.', [planner]),
  permission('safety_permits.review', 'Review and revoke scoped work order permits.', [supervisor]),
  permission('work_orders.read', 'View scoped work orders and their history.', [planner, supervisor, technician]),
  permission('work_orders.create', 'Schedule work orders for assets and crews.', [planner]),
  permission('work_orders.update', 'Revise scheduled work orders.', [planner]),
  permission('work_orders.progress', 'Start and report assigned work.', [technician]),
  permission('work_orders.complete', 'Complete assigned work.', [technician]),
  permission('maintenance_plans.read', 'View relevant maintenance plans.', operators),
  permission('maintenance_plans.create', 'Create maintenance plans.', assetManagers),
  permission('maintenance_plans.update', 'Update maintenance plans.', assetManagers),
]);

const keys = new Set(permissions.map(row => row.permission_key));
export const isPermission = key => keys.has(key);
