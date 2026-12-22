import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import db from '../src/config/data-source.js';
import env from '../src/config/env.js';
import Role from '../src/database/entities/role.entity.js';
import User from '../src/database/entities/user.entity.js';
import Permission from '../src/database/entities/permission.entity.js';
import RolePermission from '../src/database/entities/role-permission.entity.js';
import { hashPassword } from '../src/utils/password.js';
import { verifyToken } from '../src/utils/jwt.js';

const target = 'gridwatch_migration_test';
const origin = 'https://app.example.test';
Object.assign(env, {
  NODE_ENV: 'production', FRONTEND_URL: origin, JWT_SECRET: randomBytes(32).toString('hex'),
  JWT_ISSUER: 'test-api', JWT_AUDIENCE: 'test-client', LOGIN_RATE_LIMIT: 11, LOGIN_WINDOW_SECONDS: 60,
});
const { default: app } = await import('../src/app.js');

test('registered login route with PostgreSQL, cookie, CORS, CSRF and IP limits', async t => {
  db.setOptions({ database: target });
  await db.initialize();
  const runner = db.createQueryRunner();
  t.after(async () => {
    try {
      await runner.release();
    } finally {
      await db.destroy();
    }
  });
  await runner.connect();
  const [{ name }] = await runner.query('SELECT current_database() AS name');
  assert.equal(name, target);
  const { manager } = runner;
  const id = randomUUID();
  const email = id + '@example.test';
  const password = randomUUID();
  const role_name = 'Login-' + id;
  const full_name = 'Login Fixture';
  const permission_key = 'test.' + id;
  const headers = { Origin: origin, 'X-GridWatch-Request': '1', 'Content-Type': 'application/json' };

  await runner.startTransaction();
  try {
    // Route all application repositories through this same transaction.
    t.mock.method(db, 'getRepository', entity => manager.getRepository(entity));
    const { role_id } = await manager.save(Role, { role_name });
    const { user_id } = await manager.save(User, {
      email, full_name, role_id, password_hash: await hashPassword(password),
    });
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port + '/api';
    const url = base + '/auth/login';
    const send = (body, extra = {}) => fetch(url, {
      method: 'POST', headers: { ...headers, ...extra },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    async function failure(response, status) {
      assert.equal(response.status, status);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.ok(!response.headers.has('set-cookie'));
      const result = await response.json();
      assert.equal(result.success, false);
      assert.equal(result.data, null);
      return result.message;
    }
    assert.equal((await fetch(base + '/health')).status, 200);
    assert.equal((await fetch(base + '/missing')).status, 404);
    const preflight = await fetch(url, { method: 'OPTIONS', headers: {
      Origin: origin, 'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,x-gridwatch-request',
    } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
    assert.match(preflight.headers.get('access-control-allow-headers'), /x-gridwatch-request/i);
    const foreign = await send({}, { Origin: origin + '.attacker.test' });
    assert.ok(!foreign.headers.has('access-control-allow-origin'));
    await failure(foreign, 403);
    await failure(await send({}, { 'X-GridWatch-Request': '0' }), 403);
    await failure(await send({}, { 'Content-Type': 'text/plain' }), 400);
    await failure(await send('{'), 400);
    await failure(await send({ email: 'bad', password }), 400);
    const wrong = await failure(await send({ email, password: randomUUID() }), 401);
    const unknown = await failure(await send({ email: 'other-' + email, password }), 401);
    assert.equal(wrong, unknown);
    const lastLogin = async () => (await manager.findOneByOrFail(User, { user_id })).last_login_at;
    assert.equal(await lastLogin(), null);
    const mismatch = await failure(await send({ email, password, role_name: 'Administrator' }), 401);
    assert.equal(mismatch, wrong);
    assert.equal(await lastLogin(), null);

    async function success(permissions, roleSelection) {
      const response = await send({ email, password, ...(roleSelection ? { role_name: roleSelection } : {}) });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('access-control-allow-origin'), origin);
      const result = await response.json();
      assert.ok(!/password|token|argon2/i.test(JSON.stringify(result)));
      assert.deepEqual(result, { success: true, message: 'Login successful.', data: {
        user: { user_id, email, full_name, role: { role_id, role_name }, permissions },
      } });
      const [pair, ...flags] = response.headers.get('set-cookie').split('; ');
      assert.ok(pair.startsWith('gridwatch_access='));
      for (const flag of ['Max-Age=900', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/api']) {
        assert.ok(flags.includes(flag), flag);
      }
      assert.ok(!flags.some(flag => /^domain=/i.test(flag)));
      const claims = await verifyToken(pair.split('=')[1]);
      assert.equal(claims.sub, user_id);
      assert.deepEqual(Object.keys(claims).sort(), ['aud', 'exp', 'iat', 'iss', 'jti', 'sub']);
      return pair;
    }
    await success([]);
    await success([], role_name);
    assert.ok(await lastLogin() instanceof Date);
    const { permission_id } = await manager.save(Permission, {
      permission_key, module: 'test', description: 'temporary',
    });
    await manager.save(RolePermission, { role_id, permission_id });
    const cookie = await success([permission_key]);
    await t.test('me reloads current account, role and mappings without changing login time', async () => {
      const before = await lastLogin();
      const read = () => fetch(base + '/auth/me?user_id=0', {
        headers: { Cookie: 'other=1; ' + cookie, 'X-Role': 'untrusted' },
      });
      const check = async (role, permissions) => {
        const response = await read();
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.ok(!response.headers.has('set-cookie'));
        const result = await response.json();
        assert.ok(!/password|token|argon2/i.test(JSON.stringify(result)));
        assert.deepEqual(result, {
          success: true, message: 'Current user retrieved.',
          data: { user: { user_id, email, full_name, role, permissions } },
        });
      };

      const original = { role_id, role_name };
      const queries = [];
      const query = runner.query.bind(runner);
      const spy = t.mock.method(runner, 'query', (sql, ...args) => {
        queries.push(sql);
        return query(sql, ...args);
      });
      await check(original, [permission_key]);
      spy.mock.restore();
      assert.ok(queries.some(sql => sql.includes('"users"')));
      assert.ok(queries.every(sql => !sql.includes('password_hash')));

      const other = await manager.save(Role, { role_name: 'Other-' + id });
      await manager.update(User, { user_id }, { role_id: other.role_id });
      const role = { role_id: other.role_id, role_name: other.role_name };
      await check(role, []);
      await manager.save(RolePermission, { role_id: role.role_id, permission_id });
      await check(role, [permission_key]);

      const active = { is_active: true, archived_at: null, account_status: 'active' };
      for (const change of [
        { account_status: 'inactive' }, { account_status: 'locked' },
        { archived_at: new Date() }, { is_active: false },
      ]) {
        await manager.update(User, { user_id }, { ...active, ...change });
        assert.equal(await failure(await read(), 401), 'Authentication required.');
      }
      await manager.update(User, { user_id }, { ...active, role_id });
      assert.deepEqual(await lastLogin(), before);
      db.getRepository.mock.mockImplementationOnce(() => { throw new Error('database unavailable'); });
      await failure(await read(), 500);
      await check(original, [permission_key]);
    });
    env.NODE_ENV = 'development';
    const local = await send({ email, password });
    assert.equal(local.status, 200);
    assert.ok(!local.headers.get('set-cookie').includes('Secure'));
    await local.json();
    await failure(await send({ email, password: 'x'.repeat(1025) }), 400);

    const logs = [];
    const log = t.mock.method(console, 'error', (...args) => logs.push(args));
    db.getRepository.mock.mockImplementationOnce(() => { throw new Error('private details'); });
    const message = await failure(await send({ email, password }), 500);
    assert.equal(message, 'Internal server error.');
    assert.ok(JSON.stringify(logs) === JSON.stringify([['Unexpected API request failure.']]));
    log.mock.restore();
    await failure(await send({ email, password }, { 'X-Forwarded-For': '192.0.2.1' }), 429);
    await manager.delete(User, { user_id });
    await failure(await fetch(base + '/auth/me', { headers: { Cookie: cookie } }), 401);
  } catch (error) {
    if (error.name === 'QueryFailedError') throw new Error('Fixture query failed: ' + error.code);
    throw error;
  } finally {
    await runner.rollbackTransaction();
  }
  assert.equal(await manager.countBy(User, { email }), 0);
  assert.equal(await manager.countBy(Role, { role_name }), 0);
  assert.equal(await manager.countBy(Role, { role_name: 'Other-' + id }), 0);
  assert.equal(await manager.countBy(Permission, { permission_key }), 0);
});
