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

async function userWith(...keys) {
  const { role_id } = await db.manager.save('Role', { role_name: randomUUID() });
  for (const permission_key of keys) {
    const { permission_id } = await db.manager.findOneByOrFail('Permission', {
      permission_key,
    });
    await db.manager.insert('RolePermission', { role_id, permission_id });
  }
  const { user_id } = await db.manager.save('User', {
    role_id, full_name: 'API Fixture', email: randomUUID() + '@example.test', password_hash: 'unused',
  });
  return user_id;
}

test('infrastructure lookup HTTP API', { timeout: 180000 }, async t => {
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
      await exerciseApi(t, 'http://127.0.0.1:' + server.address().port + '/api');
    } finally {
      if (server) await new Promise(resolve => server.close(resolve));
      await db.destroy();
    }
  });
});

async function exerciseApi(t, url) {
  const areaReader = await signToken(await userWith('service_areas.read'));
  const assetReader = await signToken(await userWith('assets.read'));
  const expiredAt = Math.floor(Date.now() / 1000) - 60;
  const expired = await new SignJWT({}).setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(await userWith('service_areas.read', 'assets.read'))
    .setIssuer(env.JWT_ISSUER).setAudience(env.JWT_AUDIENCE).setJti(randomUUID())
    .setIssuedAt(expiredAt - lifetimeSeconds).setExpirationTime(expiredAt)
    .sign(Buffer.from(env.JWT_SECRET, 'hex'));

  const fixtures = await seedResources();
  for (const [resource, expected] of Object.entries(fixtures)) {
    const token = ['zones', 'feeders'].includes(resource) ? areaReader : assetReader;
    async function get(query = '', status = 200, cookie = token) {
      const headers = cookie ? { Cookie: accessCookie + '=' + cookie } : {};
      const response = await fetch(url + '/' + resource + '/lookup?' + query, { headers });
      assert.equal(response.status, status, resource + '?' + query);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const result = await response.json();
      assert.equal(result.success, status === 200);
      assert.equal(typeof result.message, 'string');
      if (status !== 200) assert.equal(result.data, null);
      return result;
    }

    await t.test(resource + ' requires authentication and the specific read grant', async () => {
      for (const cookie of [null, 'invalid', expired]) await get('', 401, cookie);
      await get('', 403, token === areaReader ? assetReader : areaReader);
    });

    await t.test(resource + ' returns only eligible rows and projected fields in ID order', async () => {
      const { data, meta } = await get();
      assert.deepEqual(data, expected);
      assert.deepEqual(meta, { page: 1, limit: 20, total: expected.length, totalPages: 1 });
      for (const row of data) {
        for (const [key, value] of Object.entries(row)) {
          if (key.endsWith('_id') && value !== null) assert.match(value, /^[1-9]\d*$/);
        }
      }
      const page = await get('page=2&limit=1');
      assert.deepEqual(page.data, [expected[1]]);
      assert.deepEqual(page.meta, { page: 2, limit: 1, total: expected.length, totalPages: expected.length });
      assert.deepEqual((await get('page=99&limit=100')).data, []);
    });

    await t.test(resource + ' searches code and name literally', async () => {
      for (const term of ['mIxEd', 'nOrTh', '%', '_', '\\']) {
        assert.deepEqual((await get('search=' + encodeURIComponent(term))).data, [expected[0]], term);
      }
      const empty = await get('search=not-found');
      assert.deepEqual(empty.data, []);
      assert.deepEqual(empty.meta, { page: 1, limit: 20, total: 0, totalPages: 0 });
    });

    await t.test(resource + ' rejects malformed, repeated and unsupported parameters', async () => {
      for (const query of ['page=0', 'page=01', 'page=9007199254740991&limit=2', 'limit=-1',
        'limit=101', 'limit=1.2', 'limit=1&limit=1', 'page=1&page=2', 'search=a&search=b',
        'search=%00', 'is_active=true', 'sort=asc', 'asset_id=1']) await get(query, 400);
      const ids = {
        zones: ['service_area_id'], feeders: ['service_area_id', 'zone_id'],
        assets: ['service_area_id', 'zone_id', 'feeder_id', 'asset_type_id'], 'asset-types': [],
      }[resource];
      for (const key of ['service_area_id', 'zone_id', 'feeder_id', 'asset_type_id']) {
        if (!ids.includes(key)) {
          await get(key + '=1', 400);
          continue;
        }
        for (const value of ['', '0', '01', '-1', '1.5', '1e2', 'abc', '9223372036854775808']) {
          await get(key + '=' + value, 400);
        }
        await get(key + '=1&' + key + '=2', 400);
        assert.deepEqual((await get(key + '=9223372036854775807')).data, []);
      }
    });

    if (resource === 'asset-types') continue;
    await t.test(resource + ' combines parent filters with search and pagination', async () => {
      const [north, south] = fixtures.zones;
      const area = 'service_area_id=' + north.service_area_id;
      const zone = 'zone_id=' + north.zone_id;
      const matches = resource === 'assets' ? expected.slice(0, 2) : [expected[0]];
      assert.deepEqual((await get(area)).data, matches);
      assert.deepEqual((await get(area + '&search=South')).data, []);
      if (resource === 'zones') return;
      assert.deepEqual((await get(zone)).data, matches);
      assert.deepEqual((await get(area + '&zone_id=' + south.zone_id)).data, []);
      assert.deepEqual((await get(area + '&' + zone + '&limit=1')).data, [expected[0]]);
      if (resource === 'assets') {
        const [first, second, third] = expected;
        const feeder = 'feeder_id=' + first.feeder_id;
        const type = 'asset_type_id=' + first.asset_type_id;
        assert.deepEqual((await get(type)).data, [first, third]);
        assert.deepEqual((await get(feeder)).data, [first]);
        assert.deepEqual((await get([area, zone, feeder, type].join('&'))).data, [first]);
        assert.deepEqual((await get(feeder + '&asset_type_id=' + second.asset_type_id)).data, []);
        assert.equal(second.feeder_id, null);
      }
    });
  }
}

async function seedResources() {
  const save = (entity, values) => db.manager.save(entity, values);
  const area = (area_code, is_active = true) => save('ServiceArea', { area_code, area_name: area_code, is_active });
  const zone = ({ service_area_id }, zone_code, zone_name, is_active = true) =>
    save('Zone', { service_area_id, zone_code, zone_name, is_active });
  const feeder = ({ zone_id }, feeder_code, feeder_name, is_active = true) =>
    save('Feeder', { zone_id, feeder_code, feeder_name, is_active });
  const type = (type_code, type_name) => save('AssetType', { type_code, type_name, description: 'Private' });
  const asset = ({ zone_id }, feeder, { asset_type_id }, asset_tag, asset_name, asset_status, archived_at = null) =>
    save('Asset', { zone_id, feeder_id: feeder?.feeder_id ?? null, asset_type_id, asset_tag, asset_name,
      asset_status, archived_at, location_description: 'Private', notes: 'Private', condition_score: 55 });

  // Exercise decimal string filters above Number.MAX_SAFE_INTEGER in this disposable cluster.
  await db.query('ALTER TABLE service_areas ALTER COLUMN service_area_id RESTART WITH 9007199254740993');
  const special = 'Mixed%_\\';
  const a = await area('A');
  const north = await zone(a, special, 'North');
  const south = await zone(await area('B'), 'Plain', 'South');
  const hidden = await zone(await area('C', false), 'Hidden', 'Hidden');
  const disabled = await zone(a, 'Disabled', 'Disabled', false);
  const f = await feeder(north, special, 'North');
  await feeder(south, 'Plain', 'South');
  const inactive = await feeder(south, 'Inactive', 'Inactive', false);
  await feeder(hidden, 'Hidden', 'Hidden');
  await feeder(disabled, 'Disabled', 'Disabled');
  const transformer = await type(special, 'North');
  const cable = await type('Plain', 'South');
  await asset(north, f, transformer, special, 'North', 'active');
  await asset(north, null, cable, 'Plain', 'Cable', 'inactive');
  await asset(south, inactive, transformer, 'Third', 'South', 'under_maintenance');
  await asset(north, null, cable, 'Archived', 'Archived', 'archived');
  await asset(north, null, cable, 'Timestamp', 'Timestamp', 'active', new Date());
  await asset(hidden, null, cable, 'Hidden', 'Hidden', 'active');
  await asset(disabled, null, cable, 'Disabled', 'Disabled', 'active');

  return {
    zones: await db.query('SELECT zone_id, service_area_id, zone_code, zone_name FROM zones ORDER BY zone_id LIMIT 2'),
    feeders: await db.query('SELECT feeder_id, zone_id, feeder_code, feeder_name FROM feeders ORDER BY feeder_id LIMIT 2'),
    assets: await db.query('SELECT asset_id, asset_tag, asset_name, asset_type_id, zone_id, feeder_id, asset_status FROM assets ORDER BY asset_id LIMIT 3'),
    'asset-types': await db.query('SELECT asset_type_id, type_code, type_name FROM asset_types ORDER BY asset_type_id'),
  };
}
