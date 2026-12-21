import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import db from '../src/config/data-source.js';
import env from '../src/config/env.js';
import { seedPermissions } from '../src/database/seeds/permissions.seed.js';
import { seedInfrastructure } from '../src/database/seeds/infrastructure.seed.js';
import { accessCookie } from '../src/utils/auth-cookie.js';
import { signToken } from '../src/utils/jwt.js';
import { isolatedPostgres } from './helpers/isolated-postgres.js';

Object.assign(env, {
  FRONTEND_URL: 'http://127.0.0.1:5173', JWT_SECRET: randomBytes(32).toString('hex'),
  JWT_ISSUER: 'test-api', JWT_AUDIENCE: 'test-client', AUDIT_REQUIRED: true,
});
const { default: app } = await import('../src/app.js');

test('asset management on disposable PostgreSQL', { timeout: 180000 }, async t => {
  await isolatedPostgres(async options => {
    db.setOptions({ ...options, username: options.user, extra: options });
    await db.initialize();
    let server;
    try {
      const [connection] = await db.query('SELECT current_database() AS db, inet_server_port() AS port');
      assert.deepEqual(connection, { db: 'gridwatch_migration_test', port: options.port });
      await db.runMigrations();
      await seedPermissions(db.manager);
      await seedInfrastructure(db.manager);
      server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
      await exercise(t, 'http://127.0.0.1:' + server.address().port + '/api');
    } finally {
      if (server) await new Promise(resolve => server.close(resolve));
      await db.destroy();
    }
  });
});

async function exercise(t, api) {
  async function session(role_name) {
    const { role_id } = await db.manager.findOneByOrFail('Role', { role_name });
    const { user_id } = await db.manager.save('User', {
      role_id, full_name: 'Fixture', email: randomUUID() + '@example.test', password_hash: 'unused',
    });
    return { user_id, token: await signToken(user_id) };
  }
  const admin = await session('Administrator');
  const planner = await session('Maintenance Planner');
  const reader = await session('Dispatcher');
  async function call(method, path, body, actor = planner, headers = {}) {
    const response = await fetch(api + '/assets' + path, { method, body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Origin: env.FRONTEND_URL, 'X-GridWatch-Request': '1',
        Cookie: actor ? accessCookie + '=' + actor.token : '', ...headers } });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json();
    assert.equal(response.ok, result.success);
    if (!response.ok) assert.equal(result.data, null);
    return { status: response.status, ...result };
  }

  const [a, b] = (await call('GET', '/lookup')).data;
  const input = { asset_tag: 'TAG_%', asset_name: 'New breaker', asset_type_id: a.asset_type_id,
    zone_id: a.zone_id, feeder_id: a.feeder_id, location_description: 'Substation',
    installation_date: '2024-02-29', rated_capacity: '9999999999.99', condition_score: '100.00' };
  await t.test('authentication, grants and trusted request checks precede writes', async () => {
    assert.equal((await call('GET', '', undefined, null)).status, 401);
    for (const method of ['POST', 'PATCH', 'DELETE']) {
      const path = method === 'POST' ? '' : '/' + a.asset_id;
      assert.equal((await call(method, path, input, reader)).status, 403);
      assert.equal((await call(method, path, input, admin, { Origin: 'https://other.invalid' })).status, 403);
      assert.equal((await call(method, path, input, admin, { 'X-GridWatch-Request': '0' })).status, 403);
    }
    assert.equal((await call('GET', '?status=archived', undefined, reader)).status, 403);
  });
  await t.test('canonical IDs, dates, precision, references and field allowlist', async () => {
    for (const bad of [{ zone_id: 1 }, { zone_id: '01' }, { asset_type_id: '9223372036854775807' },
      { feeder_id: b.feeder_id }, { condition_score: '100.01' }, { rated_capacity: '1.234' },
      { installation_date: '2025-02-29' }, { created_by: admin.user_id }, { archived_at: null },
      { asset_status: 'archived' }, { asset_tag: 'a'.repeat(61) }, { asset_name: ' ' }]) {
      assert.equal((await call('POST', '', { ...input, ...bad })).status, 400);
    }
    for (const path of ['/01', '/9223372036854775808', '?limit=101', '?page=0', '?status=unknown',
      '?zone_id=1&zone_id=2', '?unknown=value']) assert.equal((await call('GET', path)).status, 400);
    assert.equal((await call('GET', '/9223372036854775807')).status, 404);
    await db.manager.update('Feeder', { feeder_id: a.feeder_id }, { is_active: false });
    assert.equal((await call('POST', '', input)).status, 400);
    await db.manager.update('Feeder', { feeder_id: a.feeder_id }, { is_active: true });
  });
  const responses = await Promise.all([call('POST', '', input), call('POST', '', input)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
  const created = responses.find(r => r.success).data;
  const path = '/' + created.asset_id;
  await t.test('detail, escaped search, pagination and combined filters', async () => {
    assert.deepEqual((await call('GET', path, undefined, reader)).data, created);
    assert.equal(created.installation_date, input.installation_date);
    assert.equal(created.rated_capacity, input.rated_capacity);
    assert.equal(created.created_by, undefined);
    const params = new URLSearchParams({ search: '_%', zone_id: a.zone_id, feeder_id: a.feeder_id,
      asset_type_id: a.asset_type_id, service_area_id: created.service_area_id, status: 'active', limit: '1' });
    const page = await call('GET', '?' + params);
    assert.equal(page.meta.total, 1);
    assert.equal(page.data[0].asset_id, created.asset_id);
    assert.equal((await call('GET', '?' + params + '&page=2')).data.length, 0);
    assert.equal((await call('GET', '?search=BREAKER')).meta.total, 3);
  });
  const revision = created.revision;
  await t.test('stale saves and duplicate tags cannot overwrite a concurrent update', async () => {
    assert.equal((await call('PATCH', path, { revision, asset_tag: a.asset_tag })).status, 409);
    assert.equal((await call('PATCH', path, { revision, zone_id: b.zone_id })).status, 400);
    const update = { revision, asset_status: 'under_maintenance', notes: 'Review', feeder_id: null };
    const race = await Promise.all([call('PATCH', path, update), call('PATCH', path, update)]);
    assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
    assert.equal((await call('DELETE', path, { revision })).status, 409);
  });
  await t.test('audit failure rolls back and returns a sanitized error', async () => {
    const current = (await call('GET', path)).data;
    await db.query('ALTER TABLE audit_logs RENAME TO unavailable_audit');
    try {
      const failed = await call('PATCH', path, { revision: current.revision, notes: 'Not saved' });
      assert.equal(failed.status, 500);
      assert.equal(failed.message, 'Internal server error.');
      assert.deepEqual((await call('GET', path)).data, current);
    } finally { await db.query('ALTER TABLE unavailable_audit RENAME TO audit_logs'); }
  });
  await t.test('archiving preserves history and excludes the asset from ordinary reads', async () => {
    const current = (await call('GET', path)).data;
    const deletion = { revision: current.revision };
    assert.equal((await call('DELETE', path, deletion, admin)).data.asset_status, 'archived');
    assert.equal((await call('DELETE', path, deletion)).status, 409);
    assert.equal((await call('GET', path, undefined, reader)).status, 404);
    assert.equal((await call('GET', '/lookup?search=TAG')).meta.total, 0);
    assert.equal((await call('GET', '?status=archived')).meta.total, 1);
    const logs = await db.query('SELECT * FROM audit_logs ORDER BY audit_id');
    assert.deepEqual(logs.map(row => row.action), ['assets.create', 'assets.update', 'assets.archive']);
    assert.ok(logs.every(row => row.target_id === created.asset_id));
    assert.equal(logs[2].actor_id, admin.user_id);
  });
  if (process.env.PLAYWRIGHT_MODULE) {
    const { exerciseBrowser } = await import('./e2e/assets.browser.mjs');
    await t.test('asset browser workflow', () => exerciseBrowser(api, env, planner, reader));
  }
}
