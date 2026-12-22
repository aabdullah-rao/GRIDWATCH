import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import db from '../src/config/data-source.js';
import env from '../src/config/env.js';
import { permissions } from '../src/config/permissions.js';
import { seedPermissions } from '../src/database/seeds/permissions.seed.js';
import Role from '../src/database/entities/role.entity.js';
import Permission from '../src/database/entities/permission.entity.js';
import RolePermission from '../src/database/entities/role-permission.entity.js';
import User from '../src/database/entities/user.entity.js';
import authenticate from '../src/middleware/auth.middleware.js';
import { requirePermission } from '../src/middleware/permission.middleware.js';
import { signToken } from '../src/utils/jwt.js';

const target = 'gridwatch_migration_test';

test('PostgreSQL permission seeding and authenticated action gates', async t => {
  db.setOptions({ database: target });
  await db.initialize();
  const runner = db.createQueryRunner();
  t.after(async () => {
    try { await runner.release(); } finally { await db.destroy(); }
  });
  await runner.connect();
  const [{ name }] = await runner.query('SELECT current_database() AS name');
  assert.equal(name, target);
  const tx = runner.manager;
  const counts = () => runner.query('SELECT (SELECT count(*) FROM roles) AS roles, ' +
    '(SELECT count(*) FROM permissions) AS permissions, ' +
    '(SELECT count(*) FROM role_permissions) AS mappings, (SELECT count(*) FROM users) AS users');
  const before = await counts();
  await runner.startTransaction();
  try {
    await t.test('conflicting metadata aborts all seed writes', async () => {
      const key = 'outages.close';
      await runner.startTransaction();
      try {
        const previous = await tx.findOneBy(Permission, { permission_key: key });
        await tx.save(Permission, {
          ...previous, permission_key: key, module: 'outages', description: 'conflict',
        });
        const snapshot = await counts();
        await assert.rejects(seedPermissions(tx), /Conflicting permission metadata: outages\.close/);
        assert.deepEqual(await counts(), snapshot);
        const row = await tx.findOneByOrFail(Permission, { permission_key: key });
        assert.equal(row.description, 'conflict');
      } finally {
        await runner.rollbackTransaction();
      }
    });

    const grants = async () => (await tx.find(RolePermission, {
      relations: { role: true, permission: true },
    })).map(row => row.role.role_name + ':' + row.permission.permission_key).sort();
    const expected = permissions.flatMap(row => row.roles.map(role => role + ':' + row.permission_key));
    const existing = await grants();
    const first = await seedPermissions(tx);
    assert.equal(first.mappings, expected.filter(pair => !existing.includes(pair)).length);
    const baseline = [...new Set([...existing, ...expected])].sort();
    assert.deepEqual(await grants(), baseline);
    assert.deepEqual(await seedPermissions(tx), { roles: 0, permissions: 0, mappings: 0 });
    assert.deepEqual(await grants(), baseline);

    await t.test('upgrade 31 permissions and 62 grants without rewriting existing rows', async () => {
      const additions = [
        'shifts.read', 'shifts.manage', 'handovers.submit', 'handovers.acknowledge',
        'sla.configure',
        'inventory.read', 'inventory.register', 'inventory.replenish', 'inventory.consume',
        'safety_permits.request', 'safety_permits.review',
        'audit_logs.read',
        'crews.create', 'crews.update', 'crews.deactivate', 'crews.manage_members', 'crews.assign_leader',
        'inspections.read', 'inspections.schedule', 'inspections.perform',
        'outages.submit_report', 'outages.update_priority_severity',
        'outages.associate_affected_resources', 'work_orders.read', 'work_orders.create',
        'work_orders.update', 'work_orders.progress', 'work_orders.complete',
      ];
      // Reconstruct the previous catalog in a savepoint, preserving unrelated rows.
      await runner.startTransaction();
      try {
        for (const permission_key of additions) {
          const { permission_id } = await tx.findOneByOrFail(Permission, { permission_key });
          await tx.delete(RolePermission, { permission_id });
          await tx.delete(Permission, { permission_id });
        }

        const snapshot = async () => runner.query(
          'SELECT p.*, rp.role_id, rp.created_at, r.role_name FROM permissions p ' +
          'JOIN role_permissions rp USING (permission_id) JOIN roles r USING (role_id) ' +
          'ORDER BY p.permission_key, r.role_name'
        );
        const previous = await snapshot();
        const original = previous.filter(row => expected.includes(row.role_name + ':' + row.permission_key));
        assert.equal(new Set(original.map(row => row.permission_key)).size, 31);
        assert.equal(original.length, 62);
        assert.equal(permissions.length, 59);
        assert.equal(expected.length, 106);
        assert.deepEqual(await seedPermissions(tx), {
          roles: 0, permissions: additions.length, mappings: expected.length - original.length,
        });
        const upgraded = await snapshot();
        assert.deepEqual(upgraded.filter(row => !additions.includes(row.permission_key)), previous);
        assert.deepEqual(upgraded.filter(row => additions.includes(row.permission_key))
          .map(row => row.role_name + ':' + row.permission_key).sort(), [
          'Administrator:audit_logs.read', 'Administrator:crews.assign_leader', 'Administrator:crews.create',
          'Administrator:crews.deactivate', 'Administrator:crews.manage_members',
          'Administrator:crews.update', 'Administrator:inventory.read', 'Administrator:inventory.register',
          'Administrator:inventory.replenish', 'Administrator:shifts.manage', 'Administrator:shifts.read', 'Administrator:sla.configure',
          'Consumer-Service Agent:outages.associate_affected_resources',
          'Consumer-Service Agent:outages.submit_report',
          'Dispatcher:handovers.acknowledge', 'Dispatcher:handovers.submit', 'Dispatcher:outages.associate_affected_resources',
          'Dispatcher:outages.update_priority_severity',
          'Dispatcher:shifts.read', 'Field Technician:handovers.acknowledge', 'Field Technician:handovers.submit',
          'Field Technician:inspections.perform', 'Field Technician:inspections.read',
          'Field Technician:inventory.consume', 'Field Technician:inventory.read',
          'Field Technician:shifts.read', 'Field Technician:work_orders.complete',
          'Field Technician:work_orders.progress',
          'Field Technician:work_orders.read',
          'Maintenance Planner:handovers.acknowledge', 'Maintenance Planner:handovers.submit',
          'Maintenance Planner:inspections.read', 'Maintenance Planner:inspections.schedule',
          'Maintenance Planner:safety_permits.request', 'Maintenance Planner:shifts.read', 'Maintenance Planner:work_orders.create',
          'Maintenance Planner:work_orders.read',
          'Maintenance Planner:work_orders.update',
          'Supervisor:handovers.acknowledge', 'Supervisor:handovers.submit',
          'Supervisor:inspections.read', 'Supervisor:safety_permits.review', 'Supervisor:shifts.read', 'Supervisor:work_orders.read',
        ]);
        assert.deepEqual(await seedPermissions(tx), { roles: 0, permissions: 0, mappings: 0 });
        assert.deepEqual(await snapshot(), upgraded);
      } finally {
        await runner.rollbackTransaction();
      }
    });

    const { role_id } = await tx.findOneByOrFail(Role, { role_name: 'Administrator' });
    const mapping = async permission_key => ({
      role_id, permission_id: (await tx.findOneByOrFail(Permission, { permission_key })).permission_id,
    });
    const read = await mapping('assets.read');
    const extra = await mapping('outages.close');
    const { user_id } = await tx.save(User, {
      full_name: 'Permission Fixture', email: randomUUID() + '@example.test',
      role_id, password_hash: 'unusable',
    });
    Object.assign(env, { JWT_SECRET: randomBytes(32).toString('hex'),
      JWT_ISSUER: 'test-api', JWT_AUDIENCE: 'test-client' });
    t.mock.method(db, 'getRepository', entity => tx.getRepository(entity));
    const app = express();
    for (const key of ['assets.read', 'outages.close']) {
      app.get('/' + key, authenticate, requirePermission(key), (req, res) => res.sendStatus(204));
    }
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port + '/';
    const headers = { Cookie: 'gridwatch_access=' + await signToken(user_id) };
    const status = async key => (await fetch(base + key, { headers })).status;
    assert.equal((await fetch(base + 'assets.read')).status, 401);
    assert.equal(await status('assets.read'), 204);
    if (baseline.includes('Administrator:outages.close')) await tx.delete(RolePermission, extra);
    assert.equal(await status('outages.close'), 403);
    await tx.delete(RolePermission, read);
    await tx.insert(RolePermission, extra);
    assert.equal(await status('assets.read'), 403);
    assert.equal(await status('outages.close'), 204);
    assert.deepEqual(await seedPermissions(tx), { roles: 0, permissions: 0, mappings: 1 });
    assert.equal(await status('assets.read'), 204);
    assert.equal(await status('outages.close'), 204);
    assert.deepEqual(await grants(), [...new Set([...baseline, 'Administrator:outages.close'])].sort());
  } finally {
    await runner.rollbackTransaction();
  }
  assert.deepEqual(await counts(), before);
});
