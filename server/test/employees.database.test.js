import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { isolatedPostgres } from './helpers/isolated-postgres.js';

test('employee management through authenticated Express routes', { timeout: 180000 }, async t => {
  await isolatedPostgres(async options => {
    const origin = 'https://example.test';
    Object.assign(process.env, {
      DB_HOST: options.host, DB_PORT: String(options.port), DB_USER: options.user,
      DB_PASSWORD: options.password, DB_NAME: options.database, AUDIT_REQUIRED: 'false',
      JWT_SECRET: randomBytes(32).toString('hex'), JWT_ISSUER: 'api', JWT_AUDIENCE: 'web', FRONTEND_URL: origin,
    });
    const { default: db } = await import('../src/config/data-source.js');
    const { default: app } = await import('../src/app.js');
    const { seedPermissions } = await import('../src/database/seeds/permissions.seed.js');
    const { createFirstAdmin } = await import('../src/services/provisioning.service.js');
    const { signToken } = await import('../src/utils/jwt.js');
    await db.initialize();
    let server;
    try {
      const [connection] = await db.query('SELECT current_database() db, inet_server_port() port');
      assert.deepEqual(connection, { db: 'gridwatch_migration_test', port: options.port });
      await db.runMigrations();
      await seedPermissions(db.manager);
      const password = randomUUID();
      const admin = await createFirstAdmin(db.manager, { full_name: 'Admin', email: 'admin@example.test', password });
      server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const url = 'http://127.0.0.1:' + server.address().port + '/api/users';
      const cookie = async id => 'gridwatch_access=' + await signToken(id);
      const headers = { cookie: await cookie(admin.user_id), Origin: origin, 'Content-Type': 'application/json',
        'X-GridWatch-Request': '1' };
      async function call(path = '', data, changes) {
        const response = await fetch(url + path, {
          method: data === undefined ? 'GET' : path ? 'PATCH' : 'POST',
          headers: { ...headers, ...changes }, body: JSON.stringify(data),
        });
        assert.equal(response.headers.get('cache-control'), 'no-store');
        const payload = await response.json();
        assert.equal(payload.success, response.ok);
        if (!response.ok) assert.equal(payload.data, null);
        assert.ok(!JSON.stringify(payload).includes(password));
        assert.ok(!JSON.stringify(payload).includes('password_hash'));
        return { status: response.status, ...payload };
      }
      const input = { full_name: 'Alex Carter', email: 'Alex@example.test', employee_no: 'EMP_01',
        password, role_name: 'Dispatcher' };
      const results = await Promise.all([call('', input), call('', input)]);
      assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
      const { user_id } = results.find(r => r.success).data.user;
      const path = '/' + user_id;
      const get = async () => (await call(path)).data.user;
      const first = await get();
      await t.test('directory pagination, literal search, effective status and role filters', async () => {
        const result = await call('?limit=1&page=2');
        assert.deepEqual(result.meta, { page: 2, limit: 1, total: 2, totalPages: 2 });
        assert.equal(result.data.roles.length, 6);
        assert.deepEqual((await call('?search=alex&role=Dispatcher&status=active')).data.users, [first]);
        assert.equal((await call('?search=EMP_')).meta.total, 1);
        assert.equal((await call('?search=%25')).meta.total, 0);
        assert.equal((await call('?status=inactive')).meta.total, 0);
        for (const suffix of ['?limit=101', '?page=0', '?search=a&search=b', '?role=invalid',
          '?status=unknown', '?extra=1', '/01', '/9223372036854775808']) {
          assert.equal((await call(suffix)).status, 400);
        }
        assert.equal((await call('/9223372036854775807')).status, 404);
      });
      await t.test('no escalation, self lockout, CSRF, field injection or unauthorized reads', async () => {
        const edit = { revision: first.revision, is_active: false };
        assert.equal((await call('', undefined, { cookie: '' })).status, 401);
        const staff = { cookie: await cookie(user_id) };
        assert.equal((await call('', undefined, staff)).status, 403);
        assert.equal((await call(path, edit, staff)).status, 403);
        assert.equal((await call(path, edit, { Origin: 'https://other.test' })).status, 403);
        assert.equal((await call('/' + admin.user_id, edit)).status, 403);
        assert.equal((await call('', { ...input, role_name: 'Administrator' })).status, 403);
        assert.equal((await call(path, { ...edit, role_name: 'Administrator' })).status, 403);
        for (const key of ['password_hash', 'account_status', 'permissions', 'role_id', 'user_id']) {
          assert.equal((await call(path, { ...edit, [key]: '1' })).status, 400);
        }
        for (const invalid of [{}, { email: 'bad' }, { phone: '1'.repeat(31) }, { is_active: 0 },
          { full_name: ' ' }, { role_name: 'dispatcher' }]) {
          assert.equal((await call(path, { revision: first.revision, ...invalid })).status, 400);
        }
        assert.deepEqual(await get(), first);
        const employeeRole = first.role.role_id;
        const { permission_id } = await db.manager.findOneByOrFail('Permission', { permission_key: 'users.read' });
        await db.manager.insert('RolePermission', { role_id: employeeRole, permission_id });
        try {
          assert.equal((await call('', undefined, staff)).status, 403);
        } finally { await db.manager.delete('RolePermission', { role_id: employeeRole, permission_id }); }
      });
      await t.test('permission revocation immediately blocks the corresponding operations', async () => {
        for (const [key, change] of [['users.read'], ['users.update', { is_active: false }],
          ['users.assign_role', { role_name: 'Supervisor' }]]) {
          const { permission_id } = await db.manager.findOneByOrFail('Permission', { permission_key: key });
          const pair = { permission_id, role_id: admin.role.role_id };
          await db.manager.delete('RolePermission', pair);
          try {
            assert.equal((await call(path, change && { revision: first.revision, ...change })).status, 403);
          } finally { await db.manager.insert('RolePermission', pair); }
        }
      });
      await t.test('atomic edits, duplicate rejection, stale revisions and competing saves', async () => {
        const edit = { revision: first.revision, full_name: 'Alex Lee', role_name: 'Supervisor', phone: '123' };
        assert.equal((await call(path, { ...edit, email: admin.email })).status, 409);
        assert.deepEqual(await get(), first);
        const races = await Promise.all([call(path, edit), call(path, edit)]);
        assert.deepEqual(races.map(r => r.status).sort(), [200, 409]);
        const saved = await get();
        assert.equal(saved.full_name, edit.full_name);
        assert.equal(saved.role.role_name, edit.role_name);
        assert.equal(saved.phone, '123');
        assert.equal((await call(path, edit)).status, 409);
      });
      await t.test('audit exceptions roll back changes and expose no internal details', async () => {
        const previous = await get();
        const env = (await import('../src/config/env.js')).default;
        env.AUDIT_REQUIRED = true;
        try {
          assert.equal((await call(path, { revision: previous.revision, phone: null })).status, 503);
        } finally { env.AUDIT_REQUIRED = false; }
        app.locals.employeeAudit = async (tx, event) => {
          assert.equal(tx.queryRunner.isTransactionActive, true);
          assert.equal(event.actorId, admin.user_id);
          await tx.query('SELECT * FROM unavailable_audit_fixture');
        };
        const failed = await call(path, { revision: previous.revision, email: 'new@example.test' });
        delete app.locals.employeeAudit;
        assert.equal(failed.status, 500);
        assert.equal(failed.message, 'Internal server error.');
        assert.deepEqual(await get(), previous);
      });
      await t.test('deactivation denies a current session, reactivation and lock protections', async () => {
        const staffCookie = await cookie(user_id);
        for (const is_active of [false, true]) {
          const result = await call(path, { revision: (await get()).revision, is_active });
          assert.equal(result.data.user.account_status, is_active ? 'active' : 'inactive');
          if (!is_active) assert.equal((await call('', undefined, { cookie: staffCookie })).status, 401);
        }
        await db.manager.update('User', { user_id }, { account_status: 'locked' });
        assert.equal((await call(path, { revision: (await get()).revision, is_active: true })).status, 409);
        await db.manager.update('User', { user_id }, { archived_at: new Date() });
        assert.equal((await call(path)).status, 404);
        assert.equal((await call('')).meta.total, 1);
      });
    } finally {
      if (server) await new Promise(resolve => server.close(resolve));
      await db.destroy();
    }
  });
});
