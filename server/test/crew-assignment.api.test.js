import { outageScopes } from '../src/config/outage-scopes.js';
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

test('crew assignment API on disposable PostgreSQL', { timeout: 180000 }, async t => {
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
  const dispatcher = await session('Dispatcher');
  async function call(method, path, body, actor = agent, headers = {}) {
    const response = await fetch(api + '/outages' + path, { method, body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Origin: env.FRONTEND_URL, 'X-GridWatch-Request': '1',
        Cookie: actor ? accessCookie + '=' + actor.token : '', ...headers } });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json();
    assert.equal(response.ok, result.success);
    if (!response.ok) assert.equal(result.data, null);
    return { status: response.status, ...result };
  }

  await seedInfrastructure(db.manager);
  const area = await db.manager.findOneByOrFail('ServiceArea', { area_code: 'D-ISB-N' });
  async function report() {
    const { outage_id } = await db.manager.save('Outage', {
      outage_reference: randomUUID(), reported_by: agent.user_id, current_status: 'Classified',
      outage_type: 'unplanned', description: 'Fixture', priority: 'high', severity: 'major',
    });
    return outage_id;
  }
  const id = await report();
  const other = await report();
  const browserId = await report();
  const areas = [area.service_area_id];
  const outages = [id, other, browserId];
  outageScopes.set(dispatcher.user_id, { areas, outages });
  async function staff(crew_id, leader) {
    const person = await session('Field Technician');
    await db.manager.insert('TechnicianProfile', { technician_id: person.user_id });
    await db.manager.insert('CrewMembership', { crew_id, technician_id: person.user_id,
      is_crew_leader: leader, valid_from: '2020-01-01' });
    outageScopes.set(person.user_id, { areas: [], outages });
    return person;
  }
  async function crew(code) {
    const { crew_id } = await db.manager.save('Crew', { crew_code: code, crew_name: code,
      home_service_area_id: area.service_area_id });
    return { crew_id, leader: await staff(crew_id, true) };
  }
  const first = await crew('Alpha');
  const second = await crew('Bravo');
  const spare = await crew('Charlie');
  const member = await staff(first.crew_id, false);
  const base = key => '/' + key + '/crew-assignments';
  const panel = (actor = dispatcher, key = id) => call('GET', base(key), undefined, actor);
  const post = (path, body, revision, actor = dispatcher, key = id, extra) =>
    call('POST', base(key) + path, body, actor, { 'If-Match': '"' + revision + '"', ...extra });
  const assign = (item, revision, key) => post('', { crew_id: item.crew_id }, revision, dispatcher, key);
  const history = actor => call('GET', base(id) + '/history', undefined, actor);
  let attempt;
  await t.test('scope, trusted request, queue and conflicting dispatch', async () => {
    assert.equal((await panel(null)).status, 401);
    assert.equal((await panel(agent)).status, 403);
    assert.equal((await panel(member)).status, 403);
    assert.equal((await post('/queue', {}, 1, dispatcher, id, { Origin: 'https://bad.invalid' })).status, 403);
    assert.equal((await assign(first, 1)).status, 409);
    assert.equal((await post('/queue', {}, 1)).status, 200);
    assert.equal((await post('/queue', {}, 1, dispatcher, other)).status, 200);
    assert.equal((await post('', { crew_id: 1 }, 2)).status, 400);
    assert.equal((await post('', { crew_id: '01' }, 2)).status, 400);
    outageScopes.set(dispatcher.user_id, { areas: [], outages });
    assert.equal((await assign(first, 2)).status, 404);
    outageScopes.set(dispatcher.user_id, { areas, outages });
    const both = await Promise.all([assign(first, 2), assign(first, 2)]);
    assert.deepEqual(both.map(r => r.status).sort(), [201, 409]);
    assert.equal((await assign(first, 2, other)).status, 409);
    const { data } = await panel();
    assert.equal(data.current_status, 'Crew Assigned');
    attempt = data.attempts[0].crew_assignment_id;
    assert.equal(typeof attempt, 'string');
    assert.equal((await history(dispatcher)).data.length, 1);
  });
  await t.test('nested targets, active sole leader, permission revocation and rollback', async () => {
    const accept = '/' + attempt + '/accept';
    assert.equal((await post(accept, {}, '2.1', first.leader, other)).status, 404);
    assert.equal((await post(accept, {}, '3.1', member)).status, 403);
    assert.equal((await post(accept, {}, '3.1', second.leader)).status, 403);
    assert.equal((await post(accept, {}, '3.2', first.leader)).status, 409);
    assert.equal((await post('/' + attempt + '/reject', { rejection_reason: ' ' }, '3.1', first.leader)).status, 400);
    const where = { technician_id: first.leader.user_id };
    await db.manager.update('TechnicianProfile', where, { employment_status: 'suspended' });
    assert.equal((await post(accept, {}, '3.1', first.leader)).status, 403);
    await db.manager.update('TechnicianProfile', where, { employment_status: 'active' });
    const { role_id } = await db.manager.findOneByOrFail('Role', { role_name: 'Field Technician' });
    const { permission_id } = await db.manager.findOneByOrFail('Permission', { permission_key: 'assignments.accept' });
    await db.manager.delete('RolePermission', { role_id, permission_id });
    assert.equal((await post(accept, {}, '3.1', first.leader)).status, 403);
    await db.manager.insert('RolePermission', { role_id, permission_id });
    await db.query('ALTER TABLE audit_logs RENAME TO unavailable_logs');
    try {
      assert.equal((await post(accept, {}, '3.1', first.leader)).status, 500);
      assert.equal((await panel()).data.version, 3);
      assert.equal((await history(member)).data.length, 1);
    } finally { await db.query('ALTER TABLE unavailable_logs RENAME TO audit_logs'); }
  });
  await t.test('rejection, replacement, withdrawal and acceptance preserve coverage and history', async () => {
    const reject = '/' + attempt + '/reject';
    assert.equal((await post(reject, { rejection_reason: 'Private reason' }, '3.1', first.leader)).status, 200);
    assert.equal((await panel()).data.current_status, 'Awaiting Crew');
    assert.equal((await assign(second, 4)).status, 409);
    const replace = item => post('/' + attempt + '/reassign', { crew_id: item.crew_id }, '4.2');
    assert.equal((await replace(first)).status, 400);
    assert.equal((await replace(second)).status, 201);
    const latest = (await panel()).data.attempts[0].crew_assignment_id;
    const row = await db.manager.findOneByOrFail('CrewAssignment', { crew_assignment_id: latest });
    assert.equal(row.previous_assignment_id, attempt);
    assert.equal((await history(member)).data.length, 2);
    assert.equal((await history(second.leader)).data.length, 1);
    const withdraw = '/' + latest + '/withdraw';
    assert.equal((await post(withdraw, {}, '5.1')).status, 400);
    assert.equal((await post(withdraw, { reason: 'Unavailable' }, '5.1')).status, 200);
    assert.equal((await assign(second, 6)).status, 201);
    const current = (await panel()).data.attempts[0].crew_assignment_id;
    const both = await Promise.all([1, 2].map(() => post('/' + current + '/accept', {}, '7.1', second.leader)));
    assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
    assert.equal((await panel()).data.current_status, 'Crew Assigned');
    assert.equal((await post('/' + current + '/withdraw', { reason: 'Late' }, '8.2')).status, 409);
    const events = (await history(dispatcher)).data;
    assert.deepEqual(events.map(e => e.to_status), ['Pending','Rejected','Pending','Withdrawn','Pending','Accepted']);
    assert.ok(events.every(e => !('reason' in e) && !('acted_by' in e)));
    assert.equal(await db.manager.countBy('OutageStatusHistory', { outage_id: id }), 6);
    assert.equal((await db.query("SELECT action FROM audit_logs WHERE action LIKE 'assignments.%'")).length, 6);
  });
  await t.test('notification delivery to scoped recipients', async () => {
    const rows0 = await db.query('SELECT DISTINCT event_type FROM notifications WHERE recipient_user_id=$1',[dispatcher.user_id]);
    for (const type of ["assignment_accepted","assignment_rejected"]) assert.ok(rows0.some(row => row.event_type === type),type);
    const rows1 = await db.query('SELECT DISTINCT event_type FROM notifications WHERE recipient_user_id=$1',[first.leader.user_id]);
    for (const type of ["assignment_received"]) assert.ok(rows1.some(row => row.event_type === type),type);
  });
  if (process.env.PLAYWRIGHT_MODULE) {
    const { exerciseBrowser } = await import('./e2e/crew-assignment.browser.mjs');
    const report = await db.manager.findOneByOrFail('Outage', { outage_id: browserId });
    await t.test('browser dispatch and response', () =>
      exerciseBrowser(api, env, dispatcher, spare.leader, report.outage_reference));
  }
  outageScopes.clear();
}
