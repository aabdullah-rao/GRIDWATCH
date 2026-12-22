import { permissions } from '../src/config/permissions.js';
import { notifyOrder } from '../src/services/notification.service.js';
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

test('work order API on disposable PostgreSQL', { timeout: 180000 }, async t => {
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
    const response = await fetch(api + (path.startsWith('/notifications') || path.startsWith('/inventory') ? '' : '/work-orders') + path, { method, body: JSON.stringify(body),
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
  const schedule = { priority: 'high', scheduled_start: time(-1), scheduled_end: time(1), crew_id: crews[0].crew_id };
  const input = { ...schedule, asset_id: assets[0].asset_id, title: 'Inspect transformer',
    instructions: 'Verify meter', permit_required: false };
  const create = (patch = {}, actor = planner) => call('POST', '', { ...input, ...patch }, actor);
  const rev = version => ({ 'If-Match': '"' + version + '"' });
  let path;
  await t.test('area and role boundaries, trust checks, validation and idempotent seeding', async () => {
    await db.query("DELETE FROM role_permissions WHERE permission_id IN (SELECT permission_id FROM permissions WHERE module='inspections')");
    await db.query("DELETE FROM permissions WHERE module='inspections'");
    const grants = permissions.flatMap(p => p.roles).length;
    assert.equal(await db.manager.count('Permission'), permissions.length - 3);
    assert.equal(await db.manager.count('RolePermission'), grants - 5);
    assert.deepEqual(await seedPermissions(db.manager), { roles: 0, permissions: 3, mappings: 5 });
    await db.query("DELETE FROM role_permissions WHERE permission_id IN (SELECT permission_id FROM permissions WHERE module='work_orders')");
    await db.query("DELETE FROM permissions WHERE module='work_orders'");
    assert.equal(await db.manager.count('Permission'), permissions.length - 5);
    assert.equal(await db.manager.count('RolePermission'), grants - 7);
    assert.deepEqual(await seedPermissions(db.manager), { roles: 0, permissions: 5, mappings: 7 });
    assert.deepEqual(await seedPermissions(db.manager), { roles: 0, permissions: 0, mappings: 0 });
    assert.equal(await db.manager.count('Permission'), permissions.length);
    assert.equal(await db.manager.count('RolePermission'), grants);
    assert.equal((await call('GET', '', undefined, null)).status, 401);
    for (const person of [supervisor, admin, tech]) assert.equal((await create({}, person)).status, 403);
    assert.equal((await call('POST', '', input, planner, { Origin: 'https://invalid.test' })).status, 403);
    assert.equal((await call('GET', '/01', undefined, planner)).status, 400);
    for (const patch of [{ asset_id: 1 }, { crew_id: '01' }, { priority: 'urgent' }, { status: 'Completed' },
      { permit_required: undefined }, { scheduled_start: time(1) }, { title: 'x'.repeat(161) }]) {
      assert.equal((await create(patch)).status, 400);
    }
    const south = await db.manager.findOneByOrFail('Asset', { asset_tag: 'D-ISB-03' });
    assert.equal((await create({ asset_id: south.asset_id })).status, 409);
  });
  await t.test('concurrent scheduling, adjacent windows, crew and asset protection', async () => {
    const pair = await Promise.all([create(), create()]);
    assert.deepEqual(pair.map(r => r.status).sort(), [201,409]);
    const order = pair.find(r => r.status === 201).data;
    assert.equal(typeof order.work_order_id, 'string');
    path = '/' + order.work_order_id;
    assert.equal((await create({ asset_id: assets[1].asset_id })).status, 409);
    assert.equal((await create({ crew_id: crews[1].crew_id })).status, 409);
    const future = await create({ scheduled_start: time(1), scheduled_end: time(2) });
    assert.equal(future.status, 201);
    assert.equal((await call('POST', '/' + future.data.work_order_id + '/start', {}, tech, rev(1))).status, 409);
    const patch = { ...schedule, priority: 'critical', crew_id: crews[1].crew_id };
    assert.equal((await call('PATCH', path, patch, planner, rev(1))).status, 200);
    assert.equal((await call('PATCH', path, schedule, planner, rev(1))).status, 409);
    assert.equal((await call('GET', '?search=transformer&priority=critical', undefined, supervisor)).meta.total, 1);
    assert.equal((await call('GET', path, undefined, other)).status, 404);
  });
  await t.test('notification retries, isolated inbox and read timestamps', async () => {
    const [order] = await db.query('SELECT * FROM work_orders WHERE work_order_id=$1',[path.slice(1)]);
    const inbox = (suffix='',actor=tech,body,headers={}) => call(body ? 'POST':'GET',
      '/notifications'+suffix,body,actor,headers);
    const count = async actor => (await inbox('/unread-count',actor)).data.unread_count;
    assert.equal((await inbox('',null)).status,401);
    assert.equal((await inbox('?status=invalid')).status,400);
    assert.equal(await count(tech),3);
    await Promise.all([1,2].map(() => db.transaction(m => notifyOrder(m,order))));
    assert.equal(await count(tech),3);
    assert.equal(await count(other),0);
    const items = (await inbox('?status=unread')).data;
    assert.equal(items.length,3);
    assert.equal(items[0].event_type,'work_order_assigned');
    assert.equal(items[0].related_entity_id,order.work_order_id);
    const mark = '/' + items[0].notification_id + '/read';
    assert.equal((await inbox(mark,other,{})).status,404);
    assert.equal((await inbox(mark,tech,{}, {Origin:'https://invalid.test'})).status,403);
    assert.equal((await inbox('/01/read',tech,{})).status,400);
    assert.equal((await inbox('/read-all',other,{})).status,200);
    assert.equal(await count(tech),3);
    assert.equal((await inbox(mark,tech,{})).status,200);
    const [read] = (await inbox('?status=read')).data;
    assert.ok(read.read_at);
    assert.equal((await inbox(mark,tech,{})).status,200);
    assert.equal((await inbox('?status=read')).data[0].read_at,read.read_at);
    assert.equal(await count(tech),2);
    await inbox('/read-all',tech,{});
    assert.equal(await count(tech),0);
    assert.equal((await inbox('?status=read')).data.length,3);
  });
  await t.test('notification failure rolls back the schedule', async () => {
    await db.query("ALTER TABLE notifications ADD CONSTRAINT test_failure CHECK(event_type <> 'work_order_assigned') NOT VALID");
    try {
      const before = await db.query('SELECT count(*) FROM work_orders');
      assert.equal((await create({ scheduled_start:time(4),scheduled_end:time(5) })).status,500);
      assert.deepEqual(await db.query('SELECT count(*) FROM work_orders'),before);
    } finally { await db.query('ALTER TABLE notifications DROP CONSTRAINT test_failure'); }
  });
  await t.test('technician workflow, rollback, history and stale decisions', async () => {
    const write = (action, body, version, user = tech) => call('POST', path + '/' + action, body, user, rev(version));
    assert.equal((await write('complete', { note: 'done' }, 2)).status, 409);
    assert.equal((await write('start', {}, 2, other)).status, 404);
    const { role_id } = await db.manager.findOneByOrFail('Role', { role_name: 'Field Technician' });
    const { permission_id } = await db.manager.findOneByOrFail('Permission', { permission_key: 'work_orders.progress' });
    await db.manager.delete('RolePermission', { role_id, permission_id });
    assert.equal((await write('start', {}, 2)).status, 403);
    await db.manager.insert('RolePermission', { role_id, permission_id });
    await db.manager.update('CrewMembership', { technician_id: tech.user_id }, { valid_to: '2021-01-01' });
    assert.equal((await write('start', {}, 2)).status, 404);
    await db.manager.update('CrewMembership', { technician_id: tech.user_id }, { valid_to: null });
    assert.equal((await write('start', {}, 2)).status, 200);
    const events = await Promise.all([1,2].map(() => write('progress', { progress: 50, note: 'Checked' }, 3)));
    assert.deepEqual(events.map(r => r.status).sort(), [200,409]);
    assert.equal((await write('progress', { progress: 49, note: 'old' }, 4)).status, 409);
    assert.equal((await write('complete', { note: '  ' }, 4)).status, 400);
    await db.query('ALTER TABLE audit_logs RENAME TO unavailable_logs');
    try {
      assert.equal((await write('complete', { note: 'Finished' }, 4)).status, 500);
      assert.equal((await call('GET', path, undefined, supervisor)).data.history.length, 4);
    } finally { await db.query('ALTER TABLE unavailable_logs RENAME TO audit_logs'); }
    assert.equal((await write('complete', { note: 'Finished' }, 4)).status, 200);
    const final = (await call('GET', path, undefined, supervisor)).data;
    assert.equal(final.progress, 100);
    assert.equal(final.history[0].note, 'Finished');
    assert.deepEqual(final.history.map(r => r.action), ['complete','progress','start','update','create']);
    assert.equal((await db.query('SELECT * FROM audit_logs WHERE target_id=$1', [final.work_order_id])).length, 5);
    assert.equal((await write('start', {}, 5)).status, 409);
  });
  await t.test('permit-required work cannot start', async () => {
    const blocked = await create({ asset_id: assets[1].asset_id, crew_id: crews[1].crew_id, permit_required: true });
    assert.equal(blocked.status, 201);
    assert.equal((await call('POST', '/' + blocked.data.work_order_id + '/start', {}, tech, rev(1))).status, 403);
  });
  await t.test('scoped permit decisions, expiry, audit rollback and restricted execution', async () => {
    const [row] = await db.query('SELECT work_order_id FROM work_orders WHERE permit_required');
    const base = '/' + row.work_order_id;
    const post = (op, body, actor, version = 1) => call('POST', base + '/' + op, body, actor, rev(version));
    const history = async () => (await call('GET', base, undefined, planner)).data.permits;
    const confirmations = ['Fixture A', 'Fixture B'];
    process.env.SAFETY_PERMIT_CHECKLIST = '[]';
    const request = () => post('permits/request', { confirmations }, planner);
    assert.equal((await request()).status, 409);
    process.env.SAFETY_PERMIT_CHECKLIST = JSON.stringify(confirmations);
    assert.equal((await post('permits/request', { confirmations: [] }, planner)).status, 400);
    assert.deepEqual((await Promise.all([request(), request()])).map(r => r.status).sort(), [200,409]);
    let permit_id = (await history())[0].permit_id;
    const decide = (action, actor = supervisor, version = 1) => post('permits/' + action,
      ['reject','revoke'].includes(action) ? { permit_id, reason: 'Fixture decision' } : { permit_id }, actor, version);
    assert.equal((await decide('approve', planner)).status, 403);
    assert.equal((await decide('approve', await session('Supervisor'))).status, 403);
    assert.equal((await decide('reject')).status, 200);
    assert.equal((await post('start', { permit_id }, tech)).status, 403);
    assert.equal((await request()).status, 200);
    assert.equal((await decide('approve')).status, 409);
    permit_id = (await history())[0].permit_id;
    await db.query("ALTER TABLE audit_logs ADD CONSTRAINT fail_permit CHECK(action<>'safety_permits.approve') NOT VALID");
    try {
      assert.equal((await decide('approve')).status, 500);
      assert.equal((await history())[0].status, 'Submitted');
    } finally { await db.query('ALTER TABLE audit_logs DROP CONSTRAINT fail_permit'); }
    assert.equal((await decide('approve')).status, 200);
    await db.query("UPDATE safety_permits SET valid_until=now()-interval '1 minute' WHERE permit_id=$1", [permit_id]);
    assert.equal((await history())[0].status, 'Expired');
    assert.equal((await post('start', { permit_id }, tech)).status, 403);
    assert.equal((await decide('expire')).status, 200);
    assert.equal((await request()).status, 200);
    permit_id = (await history())[0].permit_id;
    assert.equal((await decide('approve')).status, 200);
    assert.equal((await post('start', { permit_id }, other)).status, 404);
    assert.equal((await post('start', { permit_id }, tech)).status, 200);
    const target = { work_order_id: row.work_order_id };
    const stock = (action, body, actor = admin) => call('POST', '/inventory/' + action, body, actor);
    assert.equal((await call('GET', '/inventory', undefined, admin)).status, 403);
    workAreas.set(admin.user_id, workAreas.get(planner.user_id));
    const product = { service_area_id: workAreas.get(admin.user_id)[0], code: 'WIRE', name: 'Fixture wire', unit: 'roll' };
    assert.equal((await stock('register', product, tech)).status, 403);
    assert.equal((await stock('register', { ...product, service_area_id: '999999' })).status, 403);
    const created = await stock('register', product);
    assert.equal(created.status, 201);
    assert.equal((await stock('register', product)).status, 409);
    const { item_id } = created.data;
    const restock = { item_id, quantity: 5, version: 1, reference: randomUUID() };
    assert.equal((await stock('replenish', restock)).status, 201);
    const usage = { item_id, target, version: 2, quantity: 3, reference: randomUUID() };
    const use = (patch = {}, actor = tech) => stock('consume', { ...usage, ...patch }, actor);
    assert.equal((await use({}, other)).status, 404);
    assert.equal((await use({ quantity: 0 })).status, 400);
    assert.equal((await use({ quantity: 6 })).status, 409);
    await db.query("ALTER TABLE audit_logs ADD CONSTRAINT fail_material CHECK(action<>'inventory.consume') NOT VALID");
    try { assert.equal((await use()).status, 500); }
    finally { await db.query('ALTER TABLE audit_logs DROP CONSTRAINT fail_material'); }
    const results = await Promise.all([use(), use({ reference: randomUUID() })]);
    assert.deepEqual(results.map(r => r.status).sort(), [201,409]);
    const check = async () => (await call('GET', '/inventory?work_order_id=' + target.work_order_id, undefined, tech)).data;
    const snapshot = await check();
    assert.equal(snapshot.items[0].balance, 2);
    assert.equal(snapshot.history.length, 1);
    assert.equal((await use({ version: 3, quantity: 1, reference: snapshot.history[0].reference })).status, 409);
    assert.equal((await check()).items[0].balance, 2);
    assert.equal((await decide('revoke', supervisor, 2)).status, 200);
    assert.equal((await use({ version: 3, quantity: 1, reference: randomUUID() })).status, 403);
    const ledger = (await call('GET', '/inventory', undefined, admin)).data;
    assert.deepEqual(ledger.history.map(row => row.balance_after), [2,5]);
    assert.equal((await post('progress', { progress: 20, note: 'Test' }, tech, 2)).status, 403);
    assert.equal((await post('complete', { note: 'Test' }, tech, 2)).status, 403);
    assert.equal((await post('permits/request', { confirmations }, planner, 2)).status, 200);
    permit_id = (await history())[0].permit_id;
    assert.equal((await decide('approve', supervisor, 2)).status, 200);
    assert.equal((await decide('activate', tech, 2)).status, 200);
    assert.equal((await post('complete', { note: 'Test' }, tech, 2)).status, 200);
    assert.deepEqual((await history()).map(p => p.status), ['Closed','Revoked','Expired','Rejected']);
    assert.equal((await db.query("SELECT * FROM audit_logs WHERE action='safety_permits.close'")).length, 1);
  });
  await t.test('role changes cannot enable self-review and schedule changes invalidate approval', async () => {
    const booked = await create({ permit_required: true, scheduled_start: time(4), scheduled_end: time(5) });
    assert.equal(booked.status, 201);
    const base = '/' + booked.data.work_order_id;
    const submit = { confirmations: ['Fixture A', 'Fixture B'] };
    assert.equal((await call('POST', base + '/permits/request', submit, planner, rev(1))).status, 200);
    const detail = async () => (await call('GET', base, undefined, supervisor)).data.permits[0];
    const { permit_id } = await detail();
    const approve = actor => call('POST', base + '/permits/approve', { permit_id }, actor, rev(1));
    const changeRole = async role_name => {
      const { role_id } = await db.manager.findOneByOrFail('Role', { role_name });
      await db.manager.update('User', { user_id: planner.user_id }, { role_id });
    };
    await changeRole('Supervisor');
    try {
      assert.equal((await approve(planner)).status, 403);
    } finally { await changeRole('Maintenance Planner'); }
    assert.equal((await approve(supervisor)).status, 200);
    const update = { ...schedule, scheduled_start: time(5), scheduled_end: time(6) };
    assert.equal((await call('PATCH', base, update, planner, rev(1))).status, 200);
    const previous = await detail();
    assert.equal(previous.status, 'Cancelled');
    assert.equal(previous.decision, 'Approved');
    await assert.rejects(db.query("UPDATE work_orders SET status='In Progress',started_at=now() WHERE work_order_id=$1",
      [booked.data.work_order_id]), { code: '23514', constraint: 'work_order_permit_guard' });
  });
  if (process.env.PLAYWRIGHT_MODULE) {
    const scheduled = await create({ title: 'Browser permit', asset_id: assets[1].asset_id,
      crew_id: crews[1].crew_id, permit_required: true });
    assert.equal(scheduled.status, 201);
    const { exerciseBrowser } = await import('./e2e/work-orders.browser.mjs');
    await t.test('browser scheduling through completion', () => exerciseBrowser(api, env, planner, tech, supervisor, admin));
  }
  workAreas.clear();
}
