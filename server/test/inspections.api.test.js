import { workAreas } from '../src/config/work-order-scopes.js';
import { seedInfrastructure } from '../src/database/seeds/infrastructure.seed.js';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import db from '../src/config/data-source.js';
import env from '../src/config/env.js';
import { seedPermissions } from '../src/database/seeds/permissions.seed.js';
import { accessCookie } from '../src/utils/auth-cookie.js';
import { signToken } from '../src/utils/jwt.js';
import { isolatedPostgres } from './helpers/isolated-postgres.js';

Object.assign(env, {
  FRONTEND_URL: 'http://127.0.0.1:5173', JWT_SECRET: randomBytes(32).toString('hex'),
  JWT_ISSUER: 'test-api', JWT_AUDIENCE: 'test-client', AUDIT_REQUIRED: false,
});
const { default: app } = await import('../src/app.js');

test('inspection API on disposable PostgreSQL', { timeout: 180000 }, async t => {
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
  const agent = await session('Consumer-Service Agent');
  async function call(method, path, body, actor = agent, headers = {}) {
    const response = await fetch(api + '/inspections' + path, { method, body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Origin: env.FRONTEND_URL, 'X-GridWatch-Request': '1',
        Cookie: actor ? accessCookie + '=' + actor.token : '', ...headers } });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json();
    assert.equal(response.ok, result.success);
    if (!response.ok) assert.equal(result.data, null);
    return { status: response.status, ...result };
  }

  const tech = await session('Field Technician');
  const other = await session('Field Technician');
  const planner = await session('Maintenance Planner');
  const supervisor = await session('Supervisor');
  const admin = await session('Administrator');
  const { assets, crews } = await fixtures();
  async function fixtures() {
    await seedInfrastructure(db.manager);
    const { service_area_id } = await db.manager.findOneByOrFail('ServiceArea', { area_code: 'D-ISB-N' });
    const crews = [];
    for (const crew_code of ['North A','North B']) {
      crews.push(await db.manager.save('Crew', { crew_code, crew_name: crew_code, home_service_area_id: service_area_id }));
    }
    await db.manager.insert('TechnicianProfile', { technician_id: tech.user_id });
    for (const c of crews) await db.manager.insert('CrewMembership', {
      crew_id: c.crew_id, technician_id: tech.user_id, valid_from: '2020-01-01',
    });
    assert.equal((await call('GET', '', undefined, planner)).status, 403);
    for (const actor of [planner, supervisor]) workAreas.set(actor.user_id, [service_area_id]);
    return { crews, assets: (await call('GET', '/options', undefined, planner)).data.assets };
  }
  const now = Date.now();
  const time = hours => new Date(now + hours * 3600000).toISOString();
  const input = { asset_id: assets[0].asset_id, crew_id: crews[0].crew_id, technician_id: tech.user_id,
    scheduled_start: time(-1), scheduled_end: time(1), permit_required: false, checklist: ['Seal', 'Wiring'] };
  const create = (patch = {}, actor = planner) => call('POST', '', { ...input, ...patch }, actor);
  const rev = v => ({ 'If-Match': '"' + v + '"' });
  let path, record;
  const detail = async actor => (await call('GET', path, undefined, actor)).data;
  const post = (suffix, body, version, actor = tech) => call('POST', path + suffix, body, actor, rev(version));
  await t.test('only scoped planners schedule active same-area staff and assets', async () => {
    assert.equal((await call('GET', '', undefined, null)).status, 401);
    for (const actor of [supervisor,admin,tech]) assert.equal((await create({}, actor)).status, 403);
    assert.equal((await call('POST', '', input, planner, { Origin: 'https://untrusted.invalid' })).status, 403);
    assert.equal((await call('GET', '/001', undefined, planner)).status, 400);
    assert.equal((await call('GET', '/999999', undefined, planner)).status, 404);
    for (const patch of [{ checklist: [] }, { checklist: ['A', ' a '] }, { permit_required: undefined },
      { technician_id: 1 }, { scheduled_end: time(-1) }, { asset_id: '01' }]) {
      assert.equal((await create(patch)).status, 400);
    }
    assert.equal((await create({ technician_id: other.user_id })).status, 403);
    const south = await db.manager.findOneByOrFail('Asset', { asset_tag: 'D-ISB-03' });
    assert.equal((await create({ asset_id: south.asset_id })).status, 404);
    const results = await Promise.all([create(),create()]);
    assert.deepEqual(results.map(r => r.status).sort(), [201,409]);
    path = '/' + results.find(r => r.status === 201).data.inspection_id;
    assert.equal((await create({ asset_id: assets[1].asset_id })).status, 409);
    assert.equal((await call('GET', path, undefined, other)).status, 404);
    assert.equal((await call('GET', '', undefined, tech)).meta.total, 1);
    assert.equal((await post('/start', {}, 1, supervisor)).status, 403);
    assert.equal((await post('/start', {}, 1)).status, 200);
    assert.equal((await post('/start', {}, 1)).status, 409);
  });
  await t.test('checklist completeness, stale condition, expired membership and atomic assessment', async () => {
    record = await detail(tech);
    const [a,b] = record.checklist;
    const answers = [{ item_id: a.item_id, result: 'Pass', finding: '' },
      { item_id: b.item_id, result: 'Fail', finding: 'Frayed wire' }];
    const data = { asset_revision: record.asset_revision, responses: answers, condition_score: '0', condition_label: 'Poor' };
    const finish = patch => post('/complete', { ...data, ...patch }, 2);
    for (const patch of [{ responses: [answers[0]] }, { responses: [answers[0],answers[0]] },
      { responses: [answers[0], { ...answers[1], finding: ' ' }] }, { condition_score: '100.01' },
      { condition_label: ' ' }, { asset_status: 'archived' }]) assert.equal((await finish(patch)).status, 400);
    await db.manager.update('CrewMembership', { technician_id: tech.user_id }, { valid_to: '2022-01-01' });
    assert.equal((await finish({})).status, 404);
    await db.manager.update('CrewMembership', { technician_id: tech.user_id }, { valid_to: null });
    await db.query('UPDATE assets SET condition_score=100 WHERE asset_id=$1', [input.asset_id]);
    assert.equal((await finish({})).status, 409);
    data.asset_revision = (await detail(tech)).asset_revision;
    await db.query('ALTER TABLE audit_logs RENAME TO missing_logs');
    try {
      assert.equal((await finish({})).status, 500);
      assert.equal((await detail(tech)).checklist[0].result, null);
      assert.equal((await db.manager.findOneByOrFail('Asset', { asset_id: input.asset_id })).condition_score, '100.00');
    } finally { await db.query('ALTER TABLE missing_logs RENAME TO audit_logs'); }
    assert.equal((await finish({})).status, 200);
    assert.equal((await finish({})).status, 409);
    assert.equal((await db.manager.findOneByOrFail('Asset', { asset_id: input.asset_id })).condition_score, '0.00');
    record = await detail(supervisor);
    assert.equal(record.history[0].details.previous_score, '100.00');
    assert.equal(record.condition_label, 'Poor');
  });
  await t.test('one corrective order per failed finding, with linked asset, audit and rollback', async () => {
    const order = { title: 'Replace cable', instructions: 'Replace wire', asset_id: input.asset_id,
      crew_id: input.crew_id, priority: 'high', scheduled_start: time(2), scheduled_end: time(4), permit_required: false };
    const link = (item, actor = planner, patch = {}, version = 3) =>
      post('/items/' + item + '/work-order', { ...order,...patch }, version, actor);
    const item = record.checklist[1].item_id;
    assert.equal((await link(item, tech)).status, 403);
    assert.equal((await link(item, supervisor)).status, 403);
    assert.equal((await link('999999')).status, 404);
    assert.equal((await link(record.checklist[0].item_id)).status, 409);
    assert.equal((await link(item, planner, { asset_id: assets[1].asset_id })).status, 400);
    await db.query("ALTER TABLE audit_logs ADD CONSTRAINT test_failure CHECK(action<>'inspections.corrective')");
    try {
      assert.equal((await link(item)).status, 500);
      assert.equal((await db.query('SELECT * FROM work_orders')).length, 0);
      assert.equal((await detail(planner)).checklist[1].work_order_id, null);
    } finally { await db.query('ALTER TABLE audit_logs DROP CONSTRAINT test_failure'); }
    const results = await Promise.all([link(item),link(item)]);
    assert.deepEqual(results.map(r => r.status).sort(), [201,409]);
    assert.equal((await link(item, planner, {}, 4)).status, 409);
    const final = await detail(supervisor);
    assert.equal(final.checklist[1].work_order_id, results.find(r => r.status === 201).data.work_order_id);
    assert.deepEqual(final.history.map(e => e.action), ['corrective','complete','start','schedule']);
    assert.equal((await db.query('SELECT * FROM work_order_history')).length, 1);
    assert.equal((await db.query('SELECT * FROM audit_logs')).length, 6);
  });
  await t.test('permit and time restrictions', async () => {
    const blocked = await create({ permit_required: true });
    assert.equal((await call('POST', '/' + blocked.data.inspection_id + '/start', {}, tech, rev(1))).status, 403);
    const future = await create({ scheduled_start: time(4), scheduled_end: time(6) });
    assert.equal((await call('POST', '/' + future.data.inspection_id + '/start', {}, tech, rev(1))).status, 409);
  });
  await t.test('notification delivery to scoped recipients', async () => {
    const rows0 = await db.query('SELECT DISTINCT event_type FROM notifications WHERE recipient_user_id=$1',[tech.user_id]);
    for (const type of ["inspection_assigned"]) assert.ok(rows0.some(row => row.event_type === type),type);
  });
  if (process.env.PLAYWRIGHT_MODULE) {
    const { exerciseBrowser } = await import('./e2e/inspections.browser.mjs');
    await db.manager.insert('TechnicianProfile', { technician_id: other.user_id });
    await db.manager.insert('CrewMembership', { crew_id: input.crew_id, technician_id: other.user_id, valid_from: '2020-01-01' });
    await db.manager.update('User', { user_id: other.user_id }, { full_name: 'Browser Inspector' });
    await t.test('inspection and corrective order browser flow', () =>
      exerciseBrowser(api, env, planner, other, supervisor));
  }
  workAreas.clear();
}
