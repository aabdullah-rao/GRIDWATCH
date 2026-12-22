import assert from 'node:assert/strict';
import test from 'node:test';
import { permissions, isPermission } from '../src/config/permissions.js';
import { requirePermission } from '../src/middleware/permission.middleware.js';

const common = ['service_areas.read', 'assets.read'];
const operations = [...common, 'assignments.read', 'maintenance_plans.read'];
const planning = [...operations, 'crews.read', 'assets.create', 'assets.update',
  'assets.archive', 'maintenance_plans.create', 'maintenance_plans.update'];

const handover = ['shifts.read', 'handovers.submit', 'handovers.acknowledge'];
const expected = {
  'Consumer-Service Agent': [...common, 'outages.read', 'outages.create',
    'outages.submit_report', 'outages.associate_affected_resources'],
  Dispatcher: [...operations, ...handover, 'crews.read', 'outages.read', 'outages.classify',
    'outages.update_priority_severity', 'outages.associate_affected_resources',
    'outages.cancel', 'outages.assign_crew', 'assignments.withdraw'],
  'Field Technician': [...operations, ...handover, 'inventory.read', 'inventory.consume', 'inspections.read', 'inspections.perform', 'work_orders.read', 'work_orders.progress', 'work_orders.complete', 'outages.read', 'outages.diagnose', 'outages.repair',
    'outages.submit_restoration', 'assignments.accept', 'assignments.reject'],
  Supervisor: [...operations, ...handover, 'safety_permits.review', 'inspections.read', 'work_orders.read', 'crews.read', 'outages.read', 'outages.cancel',
    'outages.approve_restoration', 'outages.reject_restoration', 'outages.close'],
  'Maintenance Planner': [...planning, ...handover, 'safety_permits.request', 'inspections.read', 'inspections.schedule', 'work_orders.read', 'work_orders.create', 'work_orders.update'],
  Administrator: [...planning, 'shifts.read', 'shifts.manage', 'sla.configure', 'inventory.read', 'inventory.register', 'inventory.replenish', 'audit_logs.read', 'crews.create', 'crews.update', 'crews.deactivate', 'crews.manage_members',
    'crews.assign_leader', 'outages.read', 'service_areas.create', 'service_areas.update',
    'service_areas.archive', 'users.read', 'users.create', 'users.update', 'users.assign_role'],
};

test('catalog has unique valid keys and only the six proposed role grants', () => {
  const actual = {};
  assert.equal(new Set(permissions.map(row => row.permission_key)).size, 59);
  assert.equal(permissions.length, 59);
  for (const row of permissions) {
    assert.match(row.permission_key, /^[a-z_]+\.[a-z_]+$/);
    assert.ok(isPermission(row.permission_key));
    assert.equal(row.module, row.permission_key.split('.')[0]);
    assert.ok(row.description.trim() && row.description.length <= 250);
    assert.ok(row.roles.length);
    for (const name of row.roles) (actual[name] ??= []).push(row.permission_key);
  }
  for (const list of Object.values(actual)) list.sort();
  for (const list of Object.values(expected)) list.sort();
  assert.deepEqual(actual, expected);
  assert.deepEqual(Object.keys(expected).map(name => actual[name].length), [6, 15, 20, 16, 19, 30]);
  assert.equal(Object.values(actual).flat().length, 106);
});

test('action gate ignores client claims, denies unknown keys and has no Administrator bypass', () => {
  const key = 'outages.close';
  function check(required, user, status) {
    const fake = { permissions: [key], role_name: 'Supervisor' };
    const req = { user, body: fake, query: fake, headers: fake };
    const res = {
      status(code) { this.code = code; return this; },
      json(body) { this.body = body; },
    };
    let calls = 0;
    requirePermission(required)(req, res, () => calls++);
    assert.equal(calls, status === 200 ? 1 : 0);
    if (status !== 200) {
      assert.equal(res.code, status);
      assert.deepEqual(res.body, { success: false, data: null,
        message: status === 401 ? 'Authentication required.' : 'Permission denied.' });
    }
  }
  for (const action of ['inspections.read', 'inspections.schedule', 'inspections.perform',
    'work_orders.read', 'work_orders.create', 'work_orders.update',
    'work_orders.progress', 'work_orders.complete', 'outages.submit_report', 'outages.update_priority_severity',
    'outages.associate_affected_resources']) {
    check(action, undefined, 401);
    check(action, { permissions: ['outages.create', 'outages.classify', '*'] }, 403);
    for (const [role_name, grants] of Object.entries(expected)) {
      const mapped = permissions.filter(row => row.roles.includes(role_name)).map(row => row.permission_key);
      check(action, { role: { role_name }, permissions: mapped }, grants.includes(action) ? 200 : 403);
    }
  }
  check(key, undefined, 401);
  check(key, { permissions: [key] }, 200);
  check(key, { role: { role_name: 'Administrator' }, permissions: ['*', 'outages.read'] }, 403);
  check(key, { permissions: key }, 403);
  check(key, {}, 403);
  for (const invalid of [null, undefined, {}, '', '*', 'outages.*', 'outages.delete', 'ASSETS.READ']) {
    check(invalid, { permissions: [invalid] }, 403);
  }
});
