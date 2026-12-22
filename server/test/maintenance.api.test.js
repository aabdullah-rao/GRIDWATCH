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

test('maintenance API on disposable PostgreSQL', { timeout: 180000 }, async t => {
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
    const response = await fetch(api + '/maintenance-plans' + path, { method, body: JSON.stringify(body),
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
  const rev = n => ({ 'If-Match': '"' + n + '"' });
  const edit = { title:'Transformer check', instructions:'Check meter', priority:'high',
    frequency:'monthly', next_due:'2024-01-31' };
  const input = { ...edit, asset_id:assets[0].asset_id, permit_required:true };
  const schedule = { due_date:input.next_due, crew_id:crews[0].crew_id, scheduled_start:time(-1), scheduled_end:time(1) };
  const path = '/' + (await call('POST','',input,planner)).data.plan_id;
  const generate = (actor=planner,n=3) => call('POST',path+'/generate',schedule,actor,rev(n));
  await t.test('Administrator options distinguish absent scope, no assets and permission denial', async () => {
    for (const areas of [undefined, []]) {
      if (areas) workAreas.set(admin.user_id,areas);
      for (const [method,url,body] of [['GET',''],['GET','/options'],['GET',path],['POST','',input],['PATCH',path,edit]]) {
        const denied = await call(method,url,body,admin,rev(1));
        assert.equal(denied.status,403);
        assert.equal(denied.code,'MAINTENANCE_SCOPE_REQUIRED');
      }
    }
    const forbidden = await call('GET','/options',undefined,supervisor);
    assert.equal(forbidden.status,403);
    assert.equal(forbidden.code,undefined);
    workAreas.set(admin.user_id,['99999']);
    assert.deepEqual((await call('GET','/options',undefined,admin)).data.assets,[]);
    assert.equal((await call('POST','',input,admin)).status,404);
    assert.equal((await call('PATCH',path,edit,admin,rev(1))).status,404);
    workAreas.set(admin.user_id,workAreas.get(planner.user_id));
    assert.deepEqual((await call('GET','/options',undefined,admin)).data.assets,assets);
    const south = await db.manager.findOneByOrFail('Asset',{asset_tag:'D-ISB-03'});
    assert.ok(!assets.some(a=>a.asset_id===south.asset_id));
    assert.equal((await call('POST','',{...input,asset_id:south.asset_id},admin)).status,404);
  });
  await t.test('role, scope, trust, input and visibility', async () => {
    assert.equal((await call('GET','',undefined,null)).status,401);
    assert.equal((await call('GET','')).status,403);
    assert.equal((await call('POST','',input,supervisor)).status,403);
    assert.equal((await call('POST','',input,planner,{ Origin:'https://invalid.test' })).status,403);
    assert.equal((await call('POST','',{...input,next_due:'2024-02-31'},planner)).status,400);
    workAreas.set(admin.user_id,['99999']);
    assert.equal((await call('GET',path,undefined,admin)).status,404);
    workAreas.set(admin.user_id,workAreas.get(planner.user_id));
    assert.equal((await generate(admin,1)).status,403);
    assert.equal((await call('GET',path,undefined,tech)).status,404);
    assert.equal((await call('GET','?due=Overdue&search=meter',undefined,supervisor)).meta.total,1);
  });
  await t.test('pause, resume and stale generation',async () => {
    assert.equal((await call('POST',path+'/pause',{},admin,rev(1))).status,200);
    assert.equal((await generate(planner,2)).status,409);
    assert.equal((await call('POST',path+'/activate',{},planner,rev(2))).status,200);
    assert.equal((await generate(planner,1)).status,409);
  });
  await t.test('audit failure rolls back order, occurrence and date',async () => {
    await db.query("ALTER TABLE audit_logs ADD CONSTRAINT reject_generation CHECK(action <> 'maintenance_plans.generate') NOT VALID");
    try {
      assert.equal((await generate()).status,500);
      assert.equal((await db.query('SELECT * FROM work_orders')).length,0);
      assert.equal((await db.query('SELECT * FROM maintenance_occurrences')).length,3);
      assert.equal((await call('GET',path,undefined,planner)).data.next_due,input.next_due);
    } finally { await db.query('ALTER TABLE audit_logs DROP CONSTRAINT reject_generation'); }
  });
  await t.test('concurrent generation, immutable permit, scoped history and schedule edits',async () => {
    const results = await Promise.all([generate(),generate()]);
    assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
    const plan = results.find(r=>r.status===201).data;
    assert.equal(plan.next_due,'2024-02-29');
    assert.equal((await generate(planner,4)).status,409);
    const [order] = await db.query('SELECT * FROM work_orders');
    assert.equal(order.work_order_id,plan.work_order_id);
    assert.equal(order.permit_required,true);
    assert.equal((await call('GET',path,undefined,other)).status,404);
    const history = (await call('GET',path,undefined,tech)).data.history;
    assert.equal(history.length,1);
    assert.equal(history[0].work_order_id,plan.work_order_id);
    assert.equal((await call('PATCH',path,edit,planner,rev(4))).status,409);
    const update = await call('PATCH',path,{...edit,next_due:'2099-01-01'},planner,rev(4));
    assert.equal(update.data.due,'Upcoming');
    assert.equal((await call('GET',path,undefined,admin)).data.history.length,5);
  });
  if (process.env.PLAYWRIGHT_MODULE) {
    const { exerciseBrowser } = await import('./e2e/maintenance.browser.mjs');
    await t.test('browser plan creation, order scheduling and technician history', () => exerciseBrowser(api,env,planner,tech,admin));
  }
  workAreas.clear();
}

import { advance } from '../src/validators/maintenance.validator.js';
test('calendar anchors recover after shorter months', () => {
  assert.equal(advance('2024-02-29','monthly',31),'2024-03-31');
  assert.equal(advance('2024-02-29','yearly',29),'2025-02-28');
  assert.equal(advance('2025-01-31','quarterly',31),'2025-04-30');
  assert.equal(advance('2025-12-31','weekly',31),'2026-01-07');
  assert.equal(advance('2025-12-31','daily',31),'2026-01-01');
});
