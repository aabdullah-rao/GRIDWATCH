import { detectBreaches, completeMilestone, state } from '../src/services/sla-tracking.service.js';
import { outageScopes, parseScopes } from '../src/config/outage-scopes.js';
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

test('owner outage API on disposable PostgreSQL', { timeout: 180000 }, async t => {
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
  const peer = await session('Consumer-Service Agent');
  const agent = await session('Consumer-Service Agent');
  const dispatcher = await session('Dispatcher');
  const admin = await session('Administrator');
  async function call(method, path, body, actor = agent, headers = {}) {
    const response = await fetch(api + (path.startsWith('/sla') ? '' : '/outages') + path, { method, body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Origin: env.FRONTEND_URL, 'X-GridWatch-Request': '1',
        Cookie: actor ? accessCookie + '=' + actor.token : '', ...headers } });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json();
    assert.equal(response.ok, result.success);
    if (!response.ok) assert.equal(result.data, null);
    return { status: response.status, ...result };
  }

  const body = { outage_type: 'unplanned', priority: 'high', severity: 'major',
    description: 'Private description', customer_name: 'Private customer' };
  await t.test('authentication, permission, trusted request and validation', async () => {
    assert.equal((await call('GET', '', undefined, null)).status, 401);
    assert.equal((await call('GET', '', undefined, dispatcher)).status, 403);
    assert.equal((await call('POST', '', body, dispatcher)).status, 403);
    assert.equal((await call('POST', '', body, agent, { Origin: 'https://invalid.test' })).status, 403);
    assert.equal((await call('POST', '', {})).status, 400);
    assert.equal((await call('GET', '/01')).status, 400);
    assert.equal((await call('GET', '?page=0')).status, 400);
  });

  const created = await call('POST', '', { ...body, reported_by: peer.user_id });
  assert.equal(created.status, 201);
  const { outage_id, outage_reference } = created.data;
  const path = '/' + outage_id;
  await t.test('new outage, initial transition and audit bind the authenticated actor', async () => {
    assert.equal(created.data.current_status, 'New');
    assert.equal(typeof outage_id, 'string');
    assert.equal((await db.manager.findOneByOrFail('Outage', { outage_id })).reported_by, agent.user_id);
    assert.deepEqual(await db.query('SELECT action, actor_id, target_id FROM audit_logs'),
      [{ action: 'outages.create', actor_id: agent.user_id, target_id: outage_id }]);
    const history = await call('GET', path + '/status-history');
    assert.equal(history.data.length, 1);
    const [{ acted_at }] = history.data;
    assert.ok(Date.parse(acted_at));
    assert.deepEqual(history.data, [{ from_status: null, to_status: 'New', acted_at }]);
  });
  await t.test('filtered list, detail and history exclude peers and private fields', async () => {
    const result = await call('GET', '?page=1&limit=5&current_status=New&search=' + outage_reference);
    assert.equal(result.meta.total, 1);
    assert.equal((await call('GET', '?priority=low')).meta.total, 0);
    const detail = await call('GET', path);
    assert.deepEqual(detail.data, { ...created.data, created_at: result.data[0].created_at });
    assert.deepEqual(result.data, [detail.data]);
    assert.equal((await call('GET', '', undefined, peer)).meta.total, 0);
    assert.equal((await call('GET', path, undefined, peer)).status, 404);
    assert.ok([403, 404].includes((await call('GET', path + '/status-history', undefined, peer)).status));
  });
  await t.test('archived reports leave all three read surfaces', async () => {
    await db.manager.update('Outage', { outage_id }, { archived_at: new Date() });
    assert.equal((await call('GET', '')).meta.total, 0);
    assert.equal((await call('GET', path)).status, 404);
    assert.equal((await call('GET', path + '/status-history')).status, 404);
  });
  await t.test('missing audit storage rolls back registration and history', async () => {
    await db.query('ALTER TABLE audit_logs RENAME TO unavailable_logs');
    try {
      const result = await call('POST', '', body);
      assert.equal(result.status, 500);
      assert.doesNotMatch(result.message, /audit_logs|INSERT|Private/);
      assert.equal(await db.manager.count('Outage'), 1);
      assert.equal(await db.manager.count('OutageStatusHistory'), 1);
    } finally {
      await db.query('ALTER TABLE unavailable_logs RENAME TO audit_logs');
    }
  });
  await t.test('explicit scopes, owner submission, review, assessment, links and classification', async context => {
    await seedInfrastructure(db.manager);
    const fresh = (await call('POST', '', body)).data;
    const id = fresh.outage_id;
    const route = '/' + id;
    const { zone_id, service_area_id } = await db.manager.findOneByOrFail('Zone', { zone_code: 'N1' });
    const other = await db.manager.findOneByOrFail('Zone', { zone_code: 'S1' });
    const { asset_id } = await db.manager.findOneByOrFail('Asset', { zone_id });
    const change = (actor, suffix, payload, version, headers = {}) => call(
      ['/status', '/priority-severity'].includes(suffix) ? 'PATCH' : 'POST',
      route + suffix, payload, actor, { 'If-Match': '"' + version + '"', ...headers });
    const submit = { to_status: 'Reported' };
    const review = { to_status: 'Under Review' };
    const assessment = { priority: 'critical', severity: 'critical' };
    const zone = '/affected/zones/' + zone_id;
    assert.throws(() => parseScopes('[{"user_id":"*","areas":[],"outages":[]}]'));
    assert.equal((await change(dispatcher, '/classification', {}, 1)).status, 403);
    assert.equal((await change(agent, zone, {}, 1)).status, 403);
    assert.equal((await change(peer, '/status', submit, 1)).status, 404);
    assert.equal((await change(agent, '/status', submit, 1, { Origin: 'https://bad.invalid' })).status, 403);
    assert.equal((await change(agent, '/status', submit, 1, { 'If-Match': '*' })).status, 400);
    assert.equal((await change(agent, '/status', review, 1)).status, 403);
    const entries = parseScopes(JSON.stringify([
      { user_id: dispatcher.user_id, outages: [id], areas: [service_area_id] },
      { user_id: agent.user_id, outages: [], areas: [service_area_id] },
    ]));
    for (const [key, value] of entries) outageScopes.set(key, value);
    try {
      assert.equal((await call('GET', '', undefined, dispatcher)).meta.total, 1);
      assert.equal((await call('GET', route, undefined, dispatcher)).status, 200);
      assert.equal((await call('GET', route + '/status-history', undefined, dispatcher)).status, 403);
      assert.equal((await change(dispatcher, '/classification', {}, 1)).status, 409);
      assert.equal((await change(agent, '/affected/zones/' + other.zone_id, {}, 1)).status, 404);
      assert.equal((await change(agent, '/affected/service-areas/1', {}, 1)).status, 400);
      const options = (await call('GET', route + '/workflow')).data;
      assert.ok(options.choices.zones.some(z => z.id === zone_id));
      assert.ok(!options.choices.zones.some(z => z.id === other.zone_id));
      assert.equal((await change(agent, zone, {}, 1)).status, 200);
      assert.equal((await change(agent, zone, {}, 2)).status, 409);
      const { role_id } = await db.manager.findOneByOrFail('User', { user_id: agent.user_id });
      const { permission_id } = await db.manager.findOneByOrFail('Permission', { permission_key: 'outages.submit_report' });
      await db.manager.delete('RolePermission', { role_id, permission_id });
      try {
        assert.equal((await change(agent, '/status', submit, 2)).status, 403);
      } finally {
        await db.manager.insert('RolePermission', { role_id, permission_id });
      }
      const both = await Promise.all([1, 2].map(() => change(agent, '/status', submit, 2)));
      assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
      assert.equal((await change(dispatcher, '/priority-severity', assessment, 3)).status, 409);
      assert.equal((await change(dispatcher, '/status', review, 3)).status, 200);
      assert.equal((await change(dispatcher, '/priority-severity', {}, 4)).status, 400);
      assert.equal((await change(dispatcher, '/priority-severity', assessment, 4)).status, 200);
      assert.equal((await change(dispatcher, '/classification', {}, 4)).status, 409);
      assert.equal((await change(dispatcher, '/classification', assessment, 5)).status, 400);
      assert.equal((await change(dispatcher, '/affected/assets/' + asset_id, {}, 5)).status, 200);
      const policy = { ...assessment, response_minutes: 10, restoration_minutes: 60, warning_minutes: 5 };
      const publish = (actor, patch = {}) => call('POST', '/sla/policies', { ...policy, ...patch }, actor);
      assert.equal((await publish(dispatcher)).status, 403);
      assert.equal((await publish(admin, { warning_minutes: 11 })).status, 400);
      assert.equal((await publish(admin)).status, 201);
      await db.query("UPDATE outages SET reported_at=clock_timestamp()-interval '20 minutes' WHERE outage_id=$1", [id]);
      await db.query('ALTER TABLE audit_logs RENAME TO unavailable_logs');
      try {
        assert.equal((await change(dispatcher, '/classification', {}, 6)).status, 500);
        assert.equal(await db.manager.countBy('OutageStatusHistory', { outage_id: id }), 3);
        assert.equal((await db.query('SELECT * FROM sla_tracking')).length, 0);
      } finally {
        await db.query('ALTER TABLE unavailable_logs RENAME TO audit_logs');
      }
      assert.equal((await change(dispatcher, '/classification', {}, 6)).status, 200);
      assert.equal((await change(dispatcher, '/priority-severity', assessment, 7)).status, 409);
      const final = (await call('GET', route)).data;
      assert.equal(final.current_status, 'Classified');
      assert.equal(final.priority, 'critical');
      const logs = await db.query("SELECT action FROM audit_logs WHERE target_id=$1 ORDER BY audit_id", [id]);
      assert.deepEqual(logs.map(row => row.action), ['outages.create', 'outages.associate_zone',
        'outages.submit_report', 'outages.start_review', 'outages.update_priority_severity',
        'outages.associate_asset', 'outages.classify']);
      await context.test('SLA scope, immutable targets, concurrent detection and late evidence', async () => {
        const read = actor => call('GET', '/sla?outage_id=' + id, undefined, actor);
        assert.equal((await read(peer)).status, 404);
        assert.equal((await read(admin)).status, 403);
        assert.equal((await call('GET', '/sla', undefined, peer)).data.rows.length, 0);
        const before = (await read(agent)).data.rows;
        const report = '/sla?references=' + encodeURIComponent(final.outage_reference);
        assert.deepEqual((await call('GET', report, undefined, dispatcher)).data.rows, before);
        assert.deepEqual((await call('GET', report, undefined, peer)).data.rows, []);
        assert.deepEqual((await call('GET', '/sla?from=2000-01-01&to=2000-01-02', undefined, agent)).data.rows, []);
        assert.equal((await call('GET', '/sla?from=2000-01-01', undefined, agent)).status, 400);
        assert.equal((await call('GET', '/sla', undefined, admin)).status, 403);
        assert.deepEqual(before.map(r => r.status), ['Breached','Pending']);
        assert.equal(Date.parse(before[1].deadline) - Date.parse(before[0].deadline), 50 * 60000);
        assert.equal((await publish(admin, { response_minutes: 30 })).status, 201);
        assert.deepEqual((await read(dispatcher)).data.rows, before);
        const supervisor = await session('Supervisor');
        outageScopes.set(supervisor.user_id, { outages: [id], areas: [] });
        const scans = await Promise.all([detectBreaches(), detectBreaches()]);
        assert.equal(scans[0] + scans[1], 1);
        assert.equal(await detectBreaches(), 0);
        const messages = await db.query("SELECT recipient_user_id FROM notifications WHERE event_type='sla_response'");
        assert.deepEqual(messages.map(r => r.recipient_user_id).sort(), [dispatcher.user_id, supervisor.user_id].sort());
        await db.transaction(async m => {
          await m.query(`INSERT INTO outage_status_history(outage_id,from_status,to_status,changed_at)
            SELECT outage_id,'Crew Assigned','Response In Progress',deadline FROM sla_tracking
            WHERE outage_id=$1 AND milestone='response'`, [id]);
          await completeMilestone(m, id, 'response');
        });
        const response = (await read(agent)).data.rows.find(r => r.milestone === 'response');
        assert.equal(response.status, 'Met');
        assert.ok(response.breach_detected_at);
        assert.equal((await call('GET', route)).data.current_status, 'Classified');
        const deadline = new Date(before[1].deadline);
        const clock = { deadline, warning_minutes: 5 };
        assert.equal(state(clock, new Date(+deadline - 300000)), 'Approaching');
        assert.equal(state(clock, deadline), 'Approaching');
        assert.equal(state(clock, new Date(+deadline + 1)), 'Breached');
        assert.equal(state({ ...clock, cancelled: true }, new Date(+deadline + 1)), 'Cancelled');
        await publish(admin, { severity: 'major' });
      });
    } finally {
      outageScopes.clear();
    }
  });
  await t.test('Administrator directory and status history require exact IDs and a live grant', async () => {
    const first = (await call('POST','',body)).data;
    const hidden = (await call('POST','',body,peer)).data;
    const target = '/' + first.outage_id;
    const read = url => call('GET',url,undefined,admin);
    for (const areas of [null,['1']]) {
      if (areas) outageScopes.set(admin.user_id,{outages:[],areas});
      for (const url of ['',target,target+'/status-history']) {
        const denied = await read(url);
        assert.equal(denied.status,403);
        assert.equal(denied.code,'OUTAGE_SCOPE_REQUIRED');
      }
    }
    outageScopes.set(admin.user_id,{outages:[first.outage_id,outage_id],areas:[]});
    try {
      const list = await read('');
      assert.equal(list.meta.total,1);
      assert.equal((await read('?search='+hidden.outage_reference)).meta.total,0);
      const detail = await read(target);
      assert.deepEqual(list.data,[detail.data]);
      assert.deepEqual(detail.data,{...first,created_at:list.data[0].created_at});
      assert.deepEqual(Object.keys(detail.data).sort(),
        ['created_at','current_status','outage_id','outage_reference','outage_type','priority','severity']);
      const history = await read(target+'/status-history');
      assert.deepEqual(history.data,[{from_status:null,to_status:'New',acted_at:history.data[0].acted_at}]);
      for (const id of [hidden.outage_id,outage_id,'9223372036854775807']) {
        for (const suffix of ['','/status-history']) assert.equal((await read('/'+id+suffix)).status,404);
      }
      for (const suffix of ['/workflow','/crew-assignments','/crew-assignments/history']) {
        assert.equal((await read(target+suffix)).status,403);
      }
      assert.equal((await call('POST','',body,admin)).status,403);
      assert.equal((await call('PATCH',target+'/status',{to_status:'Reported'},admin,{'If-Match':'"1"'})).status,403);
      assert.equal((await call('POST',target+'/classification',{},admin)).status,403);
      const [grant] = await db.query(`DELETE FROM role_permissions WHERE role_id=(SELECT role_id FROM users WHERE user_id=$1)
        AND permission_id=(SELECT permission_id FROM permissions WHERE permission_key='outages.read')
        RETURNING role_id,permission_id`,[admin.user_id]);
      try {
        for (const url of ['',target,target+'/status-history']) assert.equal((await read(url)).status,403);
      } finally {
        await db.manager.insert('RolePermission',grant);
      }
    } finally { outageScopes.delete(admin.user_id); }
  });
  if (process.env.PLAYWRIGHT_MODULE) {
    const { exerciseBrowser } = await import('./e2e/outages.browser.mjs');
    const area = await db.manager.findOneByOrFail('Zone', { zone_code: 'N1' });
    await t.test('outage browser workflow', () => exerciseBrowser(api, env, agent, dispatcher, area.service_area_id, admin));
  }
}
