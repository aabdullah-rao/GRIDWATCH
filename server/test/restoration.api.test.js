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

test('restoration API on disposable PostgreSQL', { timeout: 180000 }, async t => {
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
    const response = await fetch(api + (path.startsWith('/inventory') ? '' : '/outages') + path, { method, body: JSON.stringify(body),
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
  const supervisor = await session('Supervisor');
  const outsider = await session('Supervisor');
  const outages = [];
  for (const actor of [tech, other, supervisor]) outageScopes.set(actor.user_id, { outages, areas: [] });
  const past = minutes => new Date(Date.now() - minutes * 60000);
  async function fixture() {
    const report = await db.manager.save('Outage', {
      outage_reference: randomUUID(), reported_by: agent.user_id, current_status: 'Repair In Progress',
      reported_at: past(90), outage_type: 'unplanned', description: 'Test', priority: 'high', severity: 'major',
    });
    const { outage_id } = report;
    outages.push(outage_id);
    const { crew_assignment_id } = await db.manager.save('CrewAssignment', {
      outage_id, crew_id, assigned_by: dispatcher.user_id, assignment_status: 'Accepted',
    });
    const { diagnosis_id } = await db.manager.save('OutageDiagnosis', {
      outage_id, crew_assignment_id, recorded_by: tech.user_id, fault_category: 'Cable',
      diagnosis_details: 'Damaged cable', diagnosed_at: past(60), repair_started_at: past(45),
      repair_activity: 'Replaced cable', repair_completed_at: past(30),
    });
    return { report, outage_id, crew_assignment_id, diagnosis_id };
  }
  const { outage_id, crew_assignment_id, diagnosis_id } = await fixture();
  await db.query(`WITH fixture AS (
    INSERT INTO sla_policies(priority,severity,response_minutes,restoration_minutes,warning_minutes,published_by)
    VALUES ('high','major',15,60,5,$1) RETURNING policy_id)
    INSERT INTO sla_tracking(outage_id,milestone,policy_id,started_at,deadline)
    SELECT outage_id,'restoration',policy_id,reported_at,reported_at+interval '60 minutes'
    FROM outages CROSS JOIN fixture WHERE outage_id=$2`, [supervisor.user_id, outage_id]);
  const tracked = async () => (await db.query('SELECT completed_at FROM sla_tracking WHERE outage_id=$1', [outage_id]))[0];
  const base = '/' + outage_id;
  const assignment = base + '/crew-assignments/' + crew_assignment_id;
  const path = base + '/restorations';
  const history = async (actor = supervisor) => call('GET', path, undefined, actor);
  const post = (url, body, version, actor = supervisor, headers) => call('POST', url, body, actor,
    { 'If-Match': '"' + version + '.1"', ...headers });
  const input = { evidence: 'Verified power at site', restoration_type: 'temporary',
    actual_restoration_at: past(10).toISOString(), safety_confirmed: true, work_confirmed: true, materials_confirmed: true };
  const submit = (version, patch = {}, actor = tech) =>
    post(assignment + '/restorations', { ...input, ...patch }, version, actor);
  const approval = { review_confirmed: true };
  let first, second;
  await t.test('scope, membership, prerequisites, chronology and duplicate prevention', async () => {
    assert.equal((await history(null)).status, 401);
    assert.equal((await history(outsider)).status, 403);
    assert.equal((await history(dispatcher)).status, 403);
    assert.equal((await submit(1, {}, other)).status, 403);
    assert.equal((await post(assignment + '/restorations', input, 1, tech, { Origin: 'https://bad.invalid' })).status, 403);
    for (const patch of [{ work_confirmed: false }, { safety_confirmed: false }, { materials_confirmed: false },
      { evidence: ' ' }, { submitted_by: tech.user_id }, { restoration_type: 'unknown' },
      { actual_restoration_at: past(-10).toISOString() }, { actual_restoration_at: past(80).toISOString() },
      { actual_restoration_at: '2025-02-30T02:20:00Z' }]) assert.equal((await submit(1, patch)).status, 400);
    await db.query('UPDATE outage_diagnoses SET repair_activity=NULL');
    assert.equal((await submit(1)).status, 409);
    await db.query("UPDATE outage_diagnoses SET repair_activity='Replaced cable'");
    const [part] = await db.query(`INSERT INTO inventory_items(service_area_id,code,name,unit,balance,created_by)
      VALUES ($1,'C1','Fixture cable','roll',3,$2) RETURNING item_id`, [service_area_id, tech.user_id]);
    const target = { outage_id, crew_assignment_id, diagnosis_id };
    const consume = { item_id: part.item_id, quantity: 2, reference: randomUUID(), target, version: 1 };
    assert.equal((await call('POST', '/inventory/consume', consume, other)).status, 403);
    assert.equal((await call('POST', '/inventory/consume', {
      ...consume, target: { ...target, diagnosis_id: '9999999' },
    }, tech)).status, 404);
    assert.equal((await call('POST', '/inventory/consume', consume, tech)).status, 201);
    const attempts = await Promise.all([submit(1), submit(1)]);
    assert.deepEqual(attempts.map(a => a.status).sort(), [201, 409]);
    const { entries } = (await history()).data;
    assert.equal(entries.length, 1);
    assert.equal(entries[0].decision, 'Pending');
    assert.equal(entries[0].repairs[0].materials[0].quantity, 2);
    assert.equal((await call('POST', '/inventory/consume', consume, tech)).status, 409);
    first = path + '/' + entries[0].submission_id;
  });
  await t.test('independent review, return to repair, immutable evidence and fresh work', async () => {
    const { role_id } = await db.manager.findOneByOrFail('Role', { role_name: 'Supervisor' });
    const user = { user_id: tech.user_id };
    const original = await db.manager.findOneByOrFail('User', user);
    await db.manager.update('User', user, { role_id });
    try {
      assert.equal((await post(first + '/approve', approval, 2, tech)).status, 403);
      assert.equal((await post(first + '/reject', { reason: 'Retry' }, 2, tech)).status, 403);
    } finally { await db.manager.update('User', user, { role_id: original.role_id }); }
    assert.equal((await post(first + '/approve', {}, 2)).status, 400);
    assert.equal((await post(first + '/reject', { reason: ' ' }, 2)).status, 400);
    assert.equal((await post(first + '/reject', { reason: 'Repeat checks' }, 2)).status, 200);
    assert.equal((await history(tech)).data.current_status, 'Repair In Progress');
    assert.equal((await submit(3)).status, 409);
    const repair = assignment + '/diagnoses/' + diagnosis_id + '/repair-activities';
    assert.equal((await call('POST', repair, { repair_activity: 'Rechecked supply' }, tech,
      { 'If-Match': '"3.1.2"' })).status, 201);
    assert.equal((await submit(4, { evidence: 'New evidence', restoration_type: 'permanent' })).status, 201);
    const { entries } = (await history()).data;
    assert.equal(entries[1].rejection_reason, 'Repeat checks');
    assert.equal(entries[1].repairs[0].repair_activity, 'Replaced cable');
    assert.ok(entries[1].repairs[0].repair_completed_at);
    assert.match(entries[0].repairs[0].repair_activity, /Rechecked supply/);
    second = path + '/' + entries[0].submission_id;
    assert.equal((await post(first + '/approve', approval, 5)).status, 409);
  });
  await t.test('atomic approval, closure and assignment completion with audit failure rollback', async () => {
    assert.equal((await post(second + '/close', {}, 5)).status, 409);
    assert.equal((await post(second + '/approve', approval, 4)).status, 409);
    assert.equal((await post(second + '/approve', approval, 5, outsider)).status, 403);
    assert.equal((await tracked()).completed_at, null);
    const results = await Promise.all([1,2].map(() => post(second + '/approve', approval, 5)));
    assert.deepEqual(results.map(r => r.status).sort(), [200,409]);
    await db.query('ALTER TABLE audit_logs RENAME TO unavailable_logs');
    try {
      assert.equal((await post(second + '/close', {}, 6)).status, 500);
      assert.equal((await history()).data.current_status, 'Restored');
      assert.equal(await db.manager.count('AssignmentHistory'), 0);
    } finally { await db.query('ALTER TABLE unavailable_logs RENAME TO audit_logs'); }
    assert.equal((await post(second + '/close', {}, 6)).status, 200);
    assert.equal((await post(second + '/close', {}, 6)).status, 409);
    const final = await db.manager.findOneByOrFail('Outage', { outage_id });
    assert.equal(final.current_status, 'Closed');
    assert.equal(final.actual_restoration_at.toISOString(), input.actual_restoration_at);
    assert.ok(final.restoration_approved_at > final.actual_restoration_at);
    assert.deepEqual((await tracked()).completed_at, final.actual_restoration_at);
    assert.equal(final.closed_by, supervisor.user_id);
    assert.equal((await db.manager.findOneByOrFail('CrewAssignment', { crew_assignment_id })).assignment_status, 'Completed');
    assert.equal(await db.manager.count('AssignmentHistory'), 1);
    assert.equal(await db.manager.count('OutageStatusHistory'), 5);
    assert.deepEqual((await history(tech)).data.entries.map(e => e.decision), ['Approved','Rejected']);
    assert.deepEqual((await db.query('SELECT action FROM audit_logs ORDER BY audit_id')).map(r => r.action),
      ['inventory.consume','restorations.submit','restorations.reject','diagnoses.repair_activity','restorations.submit',
        'restorations.approve','assignments.complete','outages.close']);
  });
  await t.test('notification delivery to scoped recipients', async () => {
    const rows0 = await db.query('SELECT DISTINCT event_type FROM notifications WHERE recipient_user_id=$1',[supervisor.user_id]);
    for (const type of ["restoration_requested"]) assert.ok(rows0.some(row => row.event_type === type),type);
    const rows1 = await db.query('SELECT DISTINCT event_type FROM notifications WHERE recipient_user_id=$1',[tech.user_id]);
    for (const type of ["restoration_approved","restoration_rejected"]) assert.ok(rows1.some(row => row.event_type === type),type);
  });
  if (process.env.PLAYWRIGHT_MODULE) {
    const { exerciseBrowser } = await import('./e2e/restoration.browser.mjs');
    const next = await fixture();
    await t.test('technician and Supervisor restoration in Chrome', () =>
      exerciseBrowser(api, env, tech, supervisor, next.report.outage_reference));
  }
  outageScopes.clear();
}
