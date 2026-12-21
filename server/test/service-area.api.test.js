import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { SignJWT } from 'jose';
import db from '../src/config/data-source.js';
import env from '../src/config/env.js';
import { seedPermissions } from '../src/database/seeds/permissions.seed.js';
import { accessCookie } from '../src/utils/auth-cookie.js';
import { lifetimeSeconds, signToken } from '../src/utils/jwt.js';
import { isolatedPostgres } from './helpers/isolated-postgres.js';

const origin = 'https://app.example.test';
Object.assign(env, {
  FRONTEND_URL: origin, JWT_SECRET: randomBytes(32).toString('hex'),
  JWT_ISSUER: 'test-api', JWT_AUDIENCE: 'test-client',
});
const { default: app } = await import('../src/app.js');

async function userWith(...actions) {
  const { role_id } = await db.manager.save('Role', { role_name: randomUUID() });
  for (const action of actions) {
    const { permission_id } = await db.manager.findOneByOrFail('Permission', {
      permission_key: 'service_areas.' + action,
    });
    await db.manager.insert('RolePermission', { role_id, permission_id });
  }
  const { user_id } = await db.manager.save('User', {
    role_id, full_name: 'API Fixture', email: randomUUID() + '@example.test', password_hash: 'unused',
  });
  return user_id;
}

test('service area HTTP API', { timeout: 180000 }, async t => {
  await isolatedPostgres(async options => {
    db.setOptions({ ...options, username: options.user, extra: options });
    await db.initialize();
    let server;
    try {
      const [connection] = await db.query('SELECT current_database() AS db, inet_server_port() AS port');
      assert.deepEqual(connection, { db: 'gridwatch_migration_test', port: options.port });
      await db.runMigrations();
      await seedPermissions(db.manager);
      server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
      await exerciseApi(t, 'http://127.0.0.1:' + server.address().port + '/api/service-areas');
    } finally {
      if (server) await new Promise(resolve => server.close(resolve));
      await db.destroy();
    }
  });
});

async function exerciseApi(t, url) {
  const prefix = randomUUID().slice(0, 22);
  const codes = [prefix + 'A', prefix + 'B'];
  const adminId = await userWith('read', 'create', 'update', 'archive');
  const admin = await signToken(adminId);
  const reader = await signToken(await userWith('read'));
  const creator = await signToken(await userWith('create'));
  const editor = await signToken(await userWith('update'));
  const archiver = await signToken(await userWith('archive'));
  const expiredAt = Math.floor(Date.now() / 1000) - 60;
  const expired = await new SignJWT({}).setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(adminId).setIssuer(env.JWT_ISSUER).setAudience(env.JWT_AUDIENCE).setJti(randomUUID())
    .setIssuedAt(expiredAt - lifetimeSeconds).setExpirationTime(expiredAt)
    .sign(Buffer.from(env.JWT_SECRET, 'hex'));

  async function request(method, path, body, status, token = admin, overrides = {}) {
    const headers = new Headers();
    if (token) headers.set('Cookie', accessCookie + '=' + token);
    if (method === 'POST' || method === 'PATCH') {
      headers.set('Content-Type', 'application/json');
      headers.set('Origin', origin);
      headers.set('X-GridWatch-Request', '1');
    }
    for (const [name, value] of Object.entries(overrides)) {
      if (value === null) headers.delete(name);
      else headers.set(name, value);
    }
    const response = await fetch(url + path, { method, headers, body: JSON.stringify(body) });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json();
    if (status) assert.equal(response.status, status, method + ' ' + path);
    assert.equal(result.success, response.ok);
    assert.equal(typeof result.message, 'string');
    if (!response.ok) assert.equal(result.data, null);
    return { ...result, status: response.status };
  }
  const get = (path, status = 200) => request('GET', path, undefined, status, reader);
  const input = { area_code: ' ' + codes[0] + ' ', area_name: ' North ' + prefix + ' ', description: ' Test ' };
  const pair = await Promise.all([1, 2].map(() => request('POST', '', input, undefined, creator)));
  assert.deepEqual(pair.map(r => r.status).sort(), [201, 409]);
  const first = pair.find(r => r.success).data;
  assert.equal(first.area_code, codes[0]);
  assert.equal(first.area_name, 'North ' + prefix);
  assert.equal(first.description, 'Test');
  assert.equal(first.is_active, true);
  assert.equal(typeof first.service_area_id, 'string');
  const path = '/' + first.service_area_id;
  assert.deepEqual((await get(path)).data, first);
  const snapshot = () => db.query('SELECT * FROM service_areas ORDER BY service_area_id');
  const create = { area_code: prefix + 'C', area_name: 'Denied' };
  const update = { area_name: 'Denied' };
  await t.test('missing, invalid and expired cookies cannot read or write', async () => {
    const before = await snapshot();
    for (const token of [null, 'invalid', expired]) {
      await request('GET', '', undefined, 401, token);
      await request('GET', path, undefined, 401, token);
      await request('POST', '', create, 401, token);
      await request('PATCH', path, update, 401, token);
    }
    assert.deepEqual(await snapshot(), before);
  });

  await t.test('read, create and update are independent permissions', async () => {
    const before = await snapshot();
    await request('GET', '', undefined, 403, editor);
    await request('GET', path, undefined, 403, creator);
    await request('POST', '', create, 403, reader);
    await request('PATCH', path, update, 403, reader);
    await request('PATCH', path, { is_active: false }, 403, archiver);
    assert.deepEqual(await snapshot(), before);
  });

  await t.test('mutations require trusted origin, request marker and bounded JSON', async () => {
    const before = await snapshot();
    for (const [method, endpoint, body] of [['POST', '', create], ['PATCH', path, update]]) {
      for (const headers of [{ Origin: null }, { Origin: 'https://other.example.test' },
        { 'X-GridWatch-Request': null }, { 'X-GridWatch-Request': '0' }]) {
        await request(method, endpoint, body, 403, admin, headers);
      }
      await request(method, endpoint, body, 400, admin, { 'Content-Type': 'text/plain' });
      await request(method, endpoint, { ...body, description: 'x'.repeat(16384) }, 413);
    }
    assert.deepEqual(await snapshot(), before);
  });

  async function deniedStatusChange(is_active) {
    const before = await snapshot();
    await request('PATCH', path, { ...update, is_active }, 403, editor);
    assert.deepEqual(await snapshot(), before);
  }
  await t.test('update alone cannot archive or submit unchanged is_active', async () => {
    await deniedStatusChange(false);
    await deniedStatusChange(true);
  });
  const patch = (body, status = 200) => request('PATCH', path, body, status);
  const second = (await request('POST', '', {
    area_code: codes[1], area_name: 'South', is_active: false, description: null,
  }, 201, creator)).data;
  const search = '?search=' + prefix.toUpperCase();
  const list = await get(search);
  assert.deepEqual(list.meta, { page: 1, limit: 20, total: 2, totalPages: 1 });
  assert.deepEqual(list.data, [first, second]);
  const page = await get(search + '&page=2&limit=1');
  assert.deepEqual(page.meta, { page: 2, limit: 1, total: 2, totalPages: 2 });
  assert.deepEqual(page.data, [second]);
  assert.deepEqual((await get(search + '&is_active=false')).data, [second]);
  assert.deepEqual((await get('?search=nORTH%20' + prefix + '&is_active=true')).data, [first]);

  await patch({ area_code: codes[1] }, 409);
  for (const body of [{}, { extra: 1 }, { is_active: 'false' }, { area_code: ' ' },
    { area_name: null }, { area_name: 'x'.repeat(121) }, { area_code: 'x'.repeat(31) },
    { description: false }]) {
    await patch(body, 400);
    if (Object.keys(body).length) await request('POST', '', { ...input, ...body }, 400);
  }
  await request('POST', '', {}, 400);
  for (const id of ['0', '-1', '1.5', '1e2', 'abc', '9223372036854775808']) {
    await get('/' + id, 400);
    await request('PATCH', '/' + id, { is_active: true }, 400);
  }
  for (const query of ['page=0', 'limit=101', 'limit=2.5', 'is_active=1', 'search=a&search=b']) {
    await get('?' + query, 400);
  }
  await get('/9223372036854775807', 404);
  await request('PATCH', '/9223372036854775807', { is_active: true }, 404);
  const changed = (await request('PATCH', path, { description: null }, 200, editor)).data;
  assert.ok(changed.updated_at > first.updated_at);
  assert.deepEqual(changed, { ...first, description: null, updated_at: changed.updated_at });
  await db.query('INSERT INTO zones (service_area_id, zone_code, zone_name) VALUES ($1,$2,$3)',
    [first.service_area_id, prefix, 'Test zone']);
  await patch({ is_active: false, area_name: 'Blocked' }, 409);
  assert.deepEqual((await get(path)).data, changed);
  const zone = [first.service_area_id, prefix];
  const [saved] = await db.query('SELECT is_active FROM zones WHERE service_area_id=$1 AND zone_code=$2', zone);
  assert.equal(saved.is_active, true);
  await db.query('UPDATE zones SET is_active=false WHERE service_area_id=$1 AND zone_code=$2', zone);
  assert.equal((await patch({ is_active: false })).data.is_active, false);
  assert.equal((await get(path)).data.is_active, false);
  await t.test('reactivation requires both update and archive', async () => {
    await deniedStatusChange(true);
    assert.equal((await patch({ is_active: true })).data.is_active, true);
    assert.equal((await get(path)).data.is_active, true);
  });
  await request('DELETE', path, undefined, 404);
}
