import { outageScopes } from '../src/config/outage-scopes.js';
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

test('field work API on disposable PostgreSQL', { timeout: 180000 }, async t => {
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

  const tech = await session('Field Technician');
  const other = await session('Field Technician');
  const { service_area_id } = await db.manager.save('ServiceArea',
    { area_code: 'FIELD', area_name: 'Field test' });
  const { crew_id } = await db.manager.save('Crew',
    { crew_code: 'FIELD', crew_name: 'Field test', home_service_area_id: service_area_id });
  await db.manager.insert('TechnicianProfile', { technician_id: tech.user_id });
  await db.manager.insert('CrewMembership', { crew_id, technician_id: tech.user_id, valid_from: '2020-01-01' });
  const category = await db.manager.save('RootCauseCategory', { category_name: 'Equipment failure' });
  const cause = { root_cause_category_id: category.root_cause_category_id };
  const inactive = await db.manager.save('RootCauseCategory', { category_name: 'Old', is_active: false });
  const outages = [];
  for (const person of [dispatcher, tech, other]) outageScopes.set(person.user_id, { outages, areas: [service_area_id] });
  async function fixture(status) {
    const report = await db.manager.save('Outage', {
      outage_reference: randomUUID(), reported_by: agent.user_id, current_status: 'Crew Assigned',
      outage_type: 'unplanned', description: 'Fixture', priority: 'high', severity: 'major',
    });
    const { outage_id } = report;
    const assignment = await db.manager.save('CrewAssignment', {
      outage_id, crew_id, assigned_by: dispatcher.user_id, assignment_status: status,
    });
    outages.push(outage_id);
    return { report, assignment, base: '/' + outage_id + '/crew-assignments/' + assignment.crew_assignment_id };
  }
  const { base, report, assignment } = await fixture('Pending');
  const write = (suffix, data, rev, actor = tech, headers = {}) =>
    call(suffix.endsWith('/root-cause') ? 'PATCH' : 'POST', base + suffix, data, actor,
      { 'If-Match': '"' + rev + '"', ...headers });
  const history = (actor = tech) => call('GET', base + '/diagnoses', undefined, actor);
  const respond = '/start-response';
  const input = { fault_category: 'Cable', diagnosis_details: 'Damaged insulation' };
  await t.test('authenticated, scoped, accepted and current membership required', async () => {
    assert.equal((await history(null)).status, 401);
    assert.equal((await history(dispatcher)).status, 403);
    assert.equal((await write(respond, {}, '1.1')).status, 409);
    await db.manager.update('CrewAssignment', { crew_assignment_id: assignment.crew_assignment_id },
      { assignment_status: 'Accepted' });
    assert.equal((await history(other)).status, 403);
    assert.equal((await write(respond, {}, '1.2', tech, { Origin: 'https://bad.invalid' })).status, 403);
    assert.equal((await write(respond, { to_status: 'Closed' }, '1.2')).status, 400);
    assert.equal((await write('/diagnoses', input, '1.2')).status, 409);
    outages.pop();
    assert.equal((await history()).status, 403);
    outages.push(report.outage_id);
    const member = { technician_id: tech.user_id };
    await db.manager.update('CrewMembership', member, { valid_to: '2021-01-01' });
    assert.equal((await write(respond, {}, '1.2')).status, 403);
    await db.manager.update('CrewMembership', member, { valid_to: null });
    const results = await Promise.all([1, 2].map(() => write(respond, {}, '1.2')));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  });
  let record;
  await t.test('validate diagnoses and active categories, preserve safe history', async () => {
    const add = extra => write('/diagnoses', { ...input, ...extra }, '2.2');
    for (const invalid of [{ recorded_by: '42' }, { fault_category: 'x'.repeat(101) },
      { diagnosed_at: '2025-02-30T00:00:00Z' }, { arrived_at: '2035-01-01T12:00:00Z' },
      { root_cause_category_id: inactive.root_cause_category_id }, { root_cause_category_id: 1 }]) {
      assert.equal((await add(invalid)).status, 400);
    }
    assert.equal((await add({})).status, 201);
    assert.equal((await add({})).status, 409);
    const { meta, data } = await history();
    assert.equal(meta.revision, '3.2');
    assert.equal(meta.categories.length, 1);
    assert.equal(data.length, 1);
    assert.equal(data[0].diagnosis_details, input.diagnosis_details);
    assert.ok(!('recorded_by' in data[0]));
    assert.equal(typeof meta.records[0].diagnosis_id, 'string');
    record = '/diagnoses/' + meta.records[0].diagnosis_id;
    assert.equal((await write('/diagnoses/01/root-cause', cause, '3.2.1')).status, 400);
    assert.equal((await write('/diagnoses/999999/root-cause', cause, '3.2.1')).status, 404);
    assert.equal((await write(record + '/root-cause', cause, '3.2.1')).status, 200);
    assert.equal((await history()).data[0].root_cause_category_id, cause.root_cause_category_id);
  });
  await t.test('nested repair access, workflow, revoked grants, atomic audit and competing appends', async () => {
    const start = record + '/start-repair';
    const activity = record + '/repair-activities';
    const work = { repair_activity: 'Replaced cable' };
    assert.equal((await write(activity, work, '4.2.2')).status, 409);
    assert.equal((await write(start, {}, '4.2.1')).status, 409);
    const { role_id } = await db.manager.findOneByOrFail('Role', { role_name: 'Field Technician' });
    const { permission_id } = await db.manager.findOneByOrFail('Permission', { permission_key: 'outages.repair' });
    await db.manager.delete('RolePermission', { role_id, permission_id });
    assert.equal((await write(start, {}, '4.2.2')).status, 403);
    await db.manager.insert('RolePermission', { role_id, permission_id });
    await db.query('ALTER TABLE audit_logs RENAME TO unavailable_logs');
    try {
      const result = await write(start, {}, '4.2.2');
      assert.equal(result.status, 500);
      assert.doesNotMatch(result.message, /audit|INSERT/);
      assert.equal((await history()).data[0].repair_started_at, null);
    } finally { await db.query('ALTER TABLE unavailable_logs RENAME TO audit_logs'); }
    assert.equal((await write(start, {}, '4.2.2')).status, 200);
    assert.equal((await write(activity, {}, '5.2.3')).status, 400);
    assert.equal((await write(activity, { ...work, repair_completed_at: '2000-01-01T00:00:00Z' }, '5.2.3')).status, 400);
    const results = await Promise.all([1, 2].map(() => write(activity, work, '5.2.3')));
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
    assert.equal((await write(activity, { repair_activity: 'Checked connection' }, '6.2.4')).status, 201);
    assert.match((await history()).data[0].repair_activity, /Replaced cable\n.*Checked connection/);
    assert.equal(await db.manager.count('OutageStatusHistory'), 2);
    const logs = await db.query('SELECT action, actor_id FROM audit_logs ORDER BY audit_id');
    assert.ok(logs.every(row => row.actor_id === tech.user_id));
    assert.deepEqual(logs.map(r => r.action), ['assignments.start_response', 'diagnoses.create',
      'diagnoses.root_cause', 'diagnoses.start_repair', 'diagnoses.repair_activity', 'diagnoses.repair_activity']);
  });
  await db.manager.update('CrewAssignment', { crew_assignment_id: assignment.crew_assignment_id },
    { assignment_status: 'Completed' });
  const fresh = await fixture('Accepted');
  await t.test('actual foreign diagnosis and mismatched parent remain inaccessible', async () => {
    assert.equal((await call('GET', fresh.base.replace('/' + fresh.report.outage_id + '/',
      '/' + report.outage_id + '/') + '/diagnoses', undefined, tech)).status, 404);
    assert.equal((await call('POST', fresh.base + respond, {}, tech, { 'If-Match': '"1.1"' })).status, 200);
    assert.equal((await call('PATCH', fresh.base + record + '/root-cause', cause, tech,
      { 'If-Match': '"2.1.5"' })).status, 404);
  });
  if (process.env.PLAYWRIGHT_MODULE) {
    await db.manager.update('CrewAssignment', { crew_assignment_id: fresh.assignment.crew_assignment_id },
      { assignment_status: 'Completed' });
    const browserReport = await fixture('Accepted');
    const { exerciseBrowser } = await import('./e2e/field-work.browser.mjs');
    await t.test('technician field workflow in Chrome', () =>
      exerciseBrowser(api, env, tech, browserReport.report.outage_reference));
  }
  outageScopes.clear();
}
