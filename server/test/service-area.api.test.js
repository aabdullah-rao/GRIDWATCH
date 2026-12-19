import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import db from '../src/config/data-source.js';
import routes from '../src/routes/service-area.routes.js';
import notFound from '../src/middleware/notFound.middleware.js';
import errorHandler from '../src/middleware/error.middleware.js';

test('service area HTTP API', async t => {
  const target = 'gridwatch_migration_test';
  db.setOptions({ database: target });
  await db.initialize();
  const prefix = randomUUID().slice(0, 22);
  const codes = [prefix + 'A', prefix + 'B'];
  let verified = false;
  let server;
  t.after(async () => {
    try {
      if (server) await new Promise(resolve => server.close(resolve));
      if (verified) await db.transaction(async manager => {
        await manager.query('DELETE FROM zones WHERE zone_code = $1 AND service_area_id IN (SELECT service_area_id FROM service_areas WHERE area_code = $2)', [prefix, codes[0]]);
        await manager.query('DELETE FROM service_areas WHERE area_code = ANY($1)', [codes]);
      });
    } finally {
      await db.destroy();
    }
  });
  const [connection] = await db.query('SELECT current_database() AS db');
  assert.equal(connection.db, target);
  assert.deepEqual(await db.query('SELECT 1 FROM service_areas WHERE area_code = ANY($1)', [codes]), []);
  verified = true;

  const app = express();
  app.use(express.json());
  app.use('/api/service-areas', routes);
  app.use(notFound);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api/service-areas';
  async function request(method, path, body, status) {
    const response = await fetch(url + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const result = await response.json();
    if (status) assert.equal(response.status, status, method + ' ' + path);
    assert.equal(result.success, response.ok);
    assert.equal(typeof result.message, 'string');
    if (!response.ok) assert.equal(result.data, null);
    return { ...result, status: response.status };
  }
  const get = (path, status = 200) => request('GET', path, undefined, status);
  const input = { area_code: ' ' + codes[0] + ' ', area_name: ' North ' + prefix + ' ', description: ' Test ' };
  const pair = await Promise.all([1, 2].map(() => request('POST', '', input)));
  assert.deepEqual(pair.map(r => r.status).sort(), [201, 409]);
  const first = pair.find(r => r.success).data;
  assert.equal(first.area_code, codes[0]);
  assert.equal(first.area_name, 'North ' + prefix);
  assert.equal(first.description, 'Test');
  assert.equal(first.is_active, true);
  assert.equal(typeof first.service_area_id, 'string');
  const path = '/' + first.service_area_id;
  assert.deepEqual((await get(path)).data, first);
  const patch = (body, status = 200) => request('PATCH', path, body, status);
  const second = (await request('POST', '', {
    area_code: codes[1], area_name: 'South', is_active: false, description: null,
  }, 201)).data;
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
  const changed = (await patch({ description: null })).data;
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
  await request('DELETE', path, undefined, 404);
});
