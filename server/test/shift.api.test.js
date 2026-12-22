import { outageScopes } from '../src/config/outage-scopes.js';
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

test('shift handover API on disposable PostgreSQL', { timeout: 180000 }, async t => {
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
  const admin = await session('Administrator');
  const sender = await session('Dispatcher');
  const receiver = await session('Dispatcher');
  const outsider = await session('Dispatcher');
  const planner = await session('Maintenance Planner');
  const next = await session('Maintenance Planner');
  const base = '/shift-handover';
  async function request(actor, path = '', body, expected = 200, headers = {}) {
    const response = await fetch(api + base + path, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      headers: { Origin: env.FRONTEND_URL, 'X-GridWatch-Request':'1', 'Content-Type':'application/json',
        Cookie:actor ? accessCookie + '=' + actor.token : '', ...headers } });
    assert.equal(response.status, expected, path + ' returned ' + response.status);
    const result = await response.json();
    if (!response.ok) assert.equal(result.data, null);
    return result.data;
  }
  const now = Date.now();
  const time = h => new Date(now + h * 3600000).toISOString();
  const slot = (actor, start, end) => ({ user_id:actor.user_id, starts_at:time(start), ends_at:time(end) });
  const schedule = async (actor, start, end) => (await request(admin, '/schedule', slot(actor,start,end),201)).shift_id;
  const change = async pair => {
    await db.query('UPDATE shifts SET ends_at=$1 WHERE shift_id=$2',[time(-0.25),pair.outgoing_shift_id]);
    await db.query('UPDATE shifts SET starts_at=$1 WHERE shift_id=$2',[time(-0.25),pair.incoming_shift_id]);
  };
  await t.test('schedule eligibility, trusted requests, overlap and cancellation', async () => {
    await request(null,'',null,401);
    await request(agent,'',null,403);
    await request(sender,'/schedule',slot(sender,-1,1),403);
    await request(admin,'/schedule',slot(agent,-1,1),404);
    await request(admin,'/schedule',slot(sender,1,-1),400);
    await request(admin,'/schedule',slot(sender,-1,1),403,{Origin:'https://invalid.test'});
    const race = await Promise.allSettled([schedule(outsider,3,5),schedule(outsider,3,5)]);
    assert.equal(race.filter(r => r.status==='fulfilled').length,1);
    assert.match(race.find(r => r.status==='rejected').reason.message,/409/);
    const id = race.find(r => r.status==='fulfilled').value;
    await request(admin,'/schedule/'+id+'/cancel',{});
    await schedule(outsider,3,4);
    await schedule(outsider,4,5);
  });
  await seedInfrastructure(db.manager);
  const { service_area_id } = await db.manager.findOneByOrFail('ServiceArea',{ area_code:'D-ISB-N' });
  const { crew_id } = await db.manager.save('Crew',{crew_code:'SHIFT',crew_name:'Test crew',home_service_area_id:service_area_id});
  const { outage_id } = await db.manager.save('Outage',{outage_reference:randomUUID(),reported_by:agent.user_id,
    current_status:'Crew Assigned',outage_type:'unplanned',description:'Private',priority:'high',severity:'major'});
  const { crew_assignment_id } = await db.manager.save('CrewAssignment',{
    outage_id,crew_id,assigned_by:sender.user_id,assignment_status:'Accepted' });
  await db.query(`WITH p AS (INSERT INTO sla_policies(priority,severity,response_minutes,restoration_minutes,
    warning_minutes,published_by) VALUES ('high','major',10,60,5,$1) RETURNING policy_id)
    INSERT INTO sla_tracking(outage_id,milestone,started_at,deadline,policy_id)
    SELECT $2,'response',now(),now()+interval '10 minutes',policy_id FROM p`,[admin.user_id,outage_id]);
  const pair = { outgoing_shift_id: await schedule(sender,-1,1), incoming_shift_id: await schedule(receiver,1,3) };
  const query = '/choices?' + new URLSearchParams(pair);
  const data = { ...pair, items:['outage_id:'+outage_id,'crew_assignment_id:'+crew_assignment_id], notes:'Review coverage',version:0 };
  const scope = { outages:[outage_id],areas:[service_area_id] };
  outageScopes.set(sender.user_id,scope);
  await t.test('shared pending scope, private drafts, atomic submission and single receipt', async () => {
    assert.deepEqual(await request(sender,query),[]);
    outageScopes.set(receiver.user_id,{...scope,areas:[]});
    const choices = await request(sender,query);
    assert.equal(choices.length,1);
    assert.equal(choices[0].deadlines[0].milestone,'response');
    await request(sender,'/draft',data,403);
    outageScopes.set(receiver.user_id,scope);
    await request(sender,'/draft',{...data,items:[]},400);
    await request(sender,'/draft',{...data,incoming_shift_id:pair.outgoing_shift_id},400);
    await request(outsider,'/draft',data,403);
    const { handover_id:id } = await request(sender,'/draft',data);
    const path = '/' + id;
    await request(receiver,path,null,404);
    await request(admin,path,null,404);
    await request(sender,'/draft',{...data,version:1});
    await request(sender,path+'/submit',{version:1},409);
    await db.query("ALTER TABLE audit_logs ADD CONSTRAINT fail_submit CHECK(action<>'handovers.submit') NOT VALID");
    try { await request(sender,path+'/submit',{version:2},500); }
    finally { await db.query('ALTER TABLE audit_logs DROP CONSTRAINT fail_submit'); }
    assert.equal((await request(sender,path)).status,'Draft');
    await request(sender,path+'/submit',{version:2});
    await request(sender,'/draft',{...data,version:3},409);
    await request(receiver,path+'/acknowledge',{version:3},409);
    await request(outsider,path,null,404);
    await change(pair);
    outageScopes.delete(receiver.user_id);
    await request(receiver,path,null,403);
    await request(receiver,path+'/acknowledge',{version:3},403);
    outageScopes.set(receiver.user_id,scope);
    assert.equal((await request(receiver,path)).notes,data.notes);
    const ack = () => request(receiver,path+'/acknowledge',{version:3});
    const race = await Promise.allSettled([ack(),ack()]);
    assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
    assert.match(race.find(r=>r.status==='rejected').reason.message,/409/);
    assert.equal((await request(sender,path)).status,'Acknowledged');
    const events = await db.query("SELECT event_type FROM notifications WHERE related_entity_type='handover' ORDER BY notification_id");
    assert.deepEqual(events.map(r=>r.event_type),['handover_submitted','handover_acknowledged']);
    assert.equal((await db.manager.findOneByOrFail('CrewAssignment',{crew_assignment_id})).assignment_status,'Accepted');
  });
  const plan = { outgoing_shift_id:await schedule(planner,-1,1), incoming_shift_id:await schedule(next,1,3) };
  const { asset_id } = await db.manager.findOneByOrFail('Asset',{asset_tag:'D-ISB-01'});
  await db.query(`INSERT INTO work_orders(asset_id,crew_id,service_area_id,created_by,title,instructions,priority,
    scheduled_start,scheduled_end,permit_required) VALUES ($1,$2,$3,$4,'Shift fixture','Private','high',now(),now()+interval '1 hour',true)`,
  [asset_id,crew_id,service_area_id,planner.user_id]);
  await t.test('work area intersection and permit block',async()=>{
    const pending = '/choices?' + new URLSearchParams(plan);
    workAreas.set(planner.user_id,[service_area_id]);
    assert.deepEqual(await request(planner,pending),[]);
    workAreas.set(next.user_id,[service_area_id]);
    const [item] = await request(planner,pending);
    assert.equal(item.permit_required,true);
    assert.equal(item.permit,null);
    assert.equal(item.instructions,undefined);
  });
  if (process.env.PLAYWRIGHT_MODULE) {
    const { exerciseBrowser } = await import('./e2e/shift.browser.mjs');
    await t.test('Chrome outgoing preparation and incoming review',()=>exerciseBrowser(api,env,planner,next,()=>change(plan),admin,outsider));
  }
  workAreas.clear();
  outageScopes.clear();
}
