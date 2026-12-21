import { CreateAuditLogs1797897600000 } from '../src/database/proposals/1797897600000-CreateAuditLogs.js';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import db from '../src/config/data-source.js';
import env from '../src/config/env.js';
import User from '../src/database/entities/user.entity.js';
import Role from '../src/database/entities/role.entity.js';
import Permission from '../src/database/entities/permission.entity.js';
import RolePermission from '../src/database/entities/role-permission.entity.js';
import { seedPermissions } from '../src/database/seeds/permissions.seed.js';
import { createFirstAdmin, createEmployee } from '../src/services/provisioning.service.js';
import { verifyCredentials } from '../src/services/auth.service.js';
import { signToken } from '../src/utils/jwt.js';

const target = 'gridwatch_migration_test';
const origin = 'https://app.example.test';
Object.assign(env, {
  FRONTEND_URL: origin, JWT_SECRET: randomBytes(32).toString('hex'),
  JWT_ISSUER: 'test-api', JWT_AUDIENCE: 'test-client',
});
const { default: app } = await import('../src/app.js');

test('transactional bootstrap and protected employee provisioning', async t => {
  db.setOptions({ database: target });
  await db.initialize();
  const runner = db.createQueryRunner();
  const competitor = db.createQueryRunner();
  t.after(async () => {
    try {
      await Promise.all([runner.release(), competitor.release()]);
    } finally {
      await db.destroy();
    }
  });
  for (const connection of [runner, competitor]) {
    await connection.connect();
    const [{ name }] = await connection.query('SELECT current_database() AS name');
    assert.equal(name, target);
  }
  const counts = () => runner.query('SELECT (SELECT count(*) FROM users) AS users, ' +
    '(SELECT count(*) FROM roles) AS roles, (SELECT count(*) FROM permissions) AS permissions, ' +
    '(SELECT count(*) FROM role_permissions) AS mappings');
  const before = await counts();
  const tx = runner.manager;
  await runner.startTransaction();
  try {
    await seedPermissions(tx);
    const role = await tx.findOneByOrFail(Role, { role_name: 'Administrator' });
    const adminInput = {
      full_name: 'Bootstrap Fixture', email: randomUUID() + '@example.test', password: randomUUID(),
    };
    const grants = [];
    for (const permission_key of ['users.create', 'users.assign_role']) {
      const { permission_id } = await tx.findOneByOrFail(Permission, { permission_key });
      grants.push({ role_id: role.role_id, permission_id });
    }

    await tx.delete(RolePermission, grants[0]);
    await assert.rejects(createFirstAdmin(tx, adminInput), /mappings do not match/);
    await tx.insert(RolePermission, { ...grants[0] });
    const admin = await createFirstAdmin(tx, adminInput);
    assert.equal(admin.role.role_name, 'Administrator');
    assert.ok(await verifyCredentials(admin.email, adminInput.password, tx));

    await t.test('a second PostgreSQL connection cannot race an uncommitted bootstrap', async () => {
      await competitor.startTransaction();
      try {
        await assert.rejects(createFirstAdmin(competitor.manager, adminInput), /bootstrap in progress/);
      } finally {
        await competitor.rollbackTransaction();
      }
    });

    await t.test('an existing Administrator blocks bootstrap even when disabled or archived', async () => {
      const where = { user_id: admin.user_id };
      const active = { account_status: 'active', is_active: true, archived_at: null };
      for (const change of [{}, { is_active: false }, { account_status: 'inactive' }, { archived_at: new Date() }]) {
        await tx.update(User, where, { ...active, ...change });
        await assert.rejects(createFirstAdmin(tx, adminInput), /already exists/);
      }
      await tx.update(User, where, active);
    });

    t.mock.method(db, 'getRepository', entity => tx.getRepository(entity));
    t.mock.method(db, 'transaction', callback => tx.transaction(callback));
    const events = [];
    t.mock.method(console, 'info', event => events.push(event));
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    const endpoint = 'http://127.0.0.1:' + server.address().port + '/api/users';
    const cookie = async id => 'gridwatch_access=' + await signToken(id);
    const headers = {
      Origin: origin, 'Content-Type': 'application/json', 'X-GridWatch-Request': '1',
      Cookie: await cookie(admin.user_id),
    };
    async function post(body, status, changes = {}) {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { ...headers, ...changes }, body: JSON.stringify(body),
      });
      assert.equal(response.status, status);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.ok(!response.headers.has('set-cookie'));
      const result = await response.json();
      assert.ok(!JSON.stringify(result).includes(body.password));
      assert.ok(!/password_hash|argon2/i.test(JSON.stringify(result)));
      assert.equal(result.success, status === 201);
      if (status !== 201) assert.equal(result.data, null);
      return result.data?.user;
    }
    const employee = {
      full_name: 'Staff Fixture', role_name: 'Dispatcher',
      email: 'Staff-' + randomUUID() + '@example.test',
      employee_no: randomUUID().slice(0, 20), phone: '12345', password: ' ' + randomUUID() + ' ',
    };

    await t.test('CSRF, authentication, both grants and target role are enforced', async () => {
      await post(employee, 403, { Origin: 'https://foreign.example.test' });
      await post(employee, 403, { 'X-GridWatch-Request': '0' });
      await post(employee, 400, { 'Content-Type': 'text/plain' });
      await post(employee, 401, { Cookie: '' });
      for (const grant of grants) {
        const removed = await tx.delete(RolePermission, grant);
        assert.equal(removed.affected, 1);
        assert.equal(await tx.existsBy(RolePermission, grant), false);
        await post(employee, 403);
        await tx.insert(RolePermission, { ...grant });
      }
      await post({ ...employee, role_name: 'Administrator' }, 403);
      await post({ ...employee, role_name: 'dispatcher' }, 400);
      await post({ ...employee, is_active: false }, 400);
      await post({ ...employee, password: 'short' }, 400);
      assert.equal(events.length, 0);
    });

    await t.test('a stale Administrator cannot provision after revocation', async () => {
      for (const grant of grants) {
        await tx.delete(RolePermission, grant);
        await assert.rejects(createEmployee(employee, tx, admin.user_id), { status: 403 });
        await tx.insert(RolePermission, { ...grant });
      }
      assert.equal(await tx.existsBy(User, { email: employee.email }), false);
    });

    const staff = await post({ ...employee, email: ' ' + employee.email + ' ' }, 201);
    await t.test('only safe fields and event metadata leave the service; credentials authenticate', async () => {
      const expected = await tx.findOneByOrFail(Role, { role_name: employee.role_name });
      assert.deepEqual(staff, {
        user_id: staff.user_id, full_name: employee.full_name, email: employee.email,
        role: { role_id: expected.role_id, role_name: employee.role_name },
      });
      const stored = await tx.getRepository(User).createQueryBuilder('u')
        .addSelect('u.password_hash').where('u.user_id = :id', { id: staff.user_id }).getOneOrFail();
      assert.ok(stored.password_hash.startsWith('$argon2id$'));
      assert.equal(stored.account_status, 'active');
      assert.equal(stored.is_active, true);
      assert.equal(stored.employee_no, employee.employee_no);
      assert.equal(stored.phone, employee.phone);
      assert.deepEqual(await verifyCredentials(employee.email, employee.password, tx), staff);
      assert.equal(await verifyCredentials(employee.email, employee.password.trim(), tx), null);
      assert.equal(await verifyCredentials(employee.email.toLowerCase(), employee.password, tx), null);
      assert.equal(events.length, 1);
      assert.ok(Number.isFinite(Date.parse(events[0].timestamp)));
      assert.deepEqual(events[0], {
        event: 'account.created', actor_id: admin.user_id, user_id: staff.user_id,
        role: employee.role_name, timestamp: events[0].timestamp,
      });
    });

    await t.test('unique email and employee number produce independent 409 responses', async () => {
      await post({ ...employee, employee_no: null }, 409);
      await post({ ...employee, email: randomUUID() + '@example.test' }, 409);
      assert.equal(events.length, 1);
    });

    await t.test('the Administrator role is required even with both permissions', async () => {
      for (const grant of grants) await tx.insert(RolePermission, { ...grant, role_id: staff.role.role_id });
      await post(employee, 403, { Cookie: await cookie(staff.user_id) });
    });

    await t.test('all other allowed employee roles resolve by exact name', async () => {
      for (const role_name of ['Consumer-Service Agent', 'Field Technician', 'Supervisor', 'Maintenance Planner']) {
        const user = await post({
          role_name, full_name: 'Demo Fixture', email: randomUUID() + '@example.test', password: randomUUID(),
        }, 201);
        assert.equal(user.role.role_name, role_name);
      }
      assert.equal(events.length, 5);
    });

    await t.test('mandatory employee audit is atomic and contains no account details', async () => {
      const migration = new CreateAuditLogs1797897600000();
      const input = { ...employee, email: randomUUID() + '@example.test', employee_no: null };
      env.AUDIT_REQUIRED = true;
      try {
        await migration.up(runner);
        const created = await post(input, 201);
        const [row] = await tx.query('SELECT * FROM audit_logs');
        assert.deepEqual(Object.keys(row).sort(), ['action', 'actor_id', 'audit_id', 'occurred_at', 'target_id']);
        assert.equal(row.actor_id, admin.user_id);
        assert.equal(row.target_id, created.user_id);
        assert.equal(row.action, 'users.create');
        await post(input, 409);
        assert.equal((await tx.query('SELECT * FROM audit_logs')).length, 1);
        await migration.down(runner);
        const failed = { ...input, email: randomUUID() + '@example.test' };
        await post(failed, 500);
        assert.equal(await tx.existsBy(User, { email: failed.email }), false);
        assert.equal(events.length, 6);
      } finally { env.AUDIT_REQUIRED = false; }
    });
  } finally {
    await runner.rollbackTransaction();
  }
  assert.deepEqual(await counts(), before);
});
