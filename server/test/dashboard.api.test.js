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

test('dashboard API on disposable PostgreSQL', { timeout: 180000 }, async t => {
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
  const planner = await session('Maintenance Planner');
  const tech = await session('Field Technician');
  const other = await session('Field Technician');
  const admin = await session('Administrator');
  const supervisor = await session('Supervisor');
  const outsider = await session('Consumer-Service Agent');
  async function get(actor,query='',status=200) {
    const response = await fetch(api+'/dashboard/summary'+query,{
      headers:actor ? {Cookie:accessCookie+'='+actor.token} : {} });
    assert.equal(response.status,status);
    assert.equal(response.headers.get('cache-control'),'no-store');
    return (await response.json()).data;
  }
  await seedInfrastructure(db.manager);
  const [{asset_id,service_area_id:area}] = await db.query(`SELECT asset_id,service_area_id FROM assets
    JOIN zones USING(zone_id) JOIN service_areas USING(service_area_id) WHERE area_code='D-ISB-N' LIMIT 1`);
  const {crew_id} = await db.manager.save('Crew',{crew_code:'North',crew_name:'North',home_service_area_id:area});
  await db.manager.insert('TechnicianProfile',{technician_id:tech.user_id});
  await db.manager.insert('CrewMembership',{crew_id,technician_id:tech.user_id,valid_from:'2020-01-01',is_crew_leader:true});
  const report = async (status,owner=agent) => (await db.manager.save('Outage',{
    outage_reference:randomUUID(),reported_by:owner.user_id,current_status:status,outage_type:'unplanned',
    description:'Test',priority:'high',severity:'major',reported_at:new Date('2025-01-01T19:00:00Z'),
    actual_restoration_at:status==='Restored' ? new Date('2025-01-01T20:30:00Z') : null,
  })).outage_id;
  const waiting = await report('Awaiting Crew');
  const assigned = await report('Crew Assigned');
  await report('Restored');
  await report('Closed');
  await report('Reported',outsider);
  outageScopes.set(dispatcher.user_id,{areas:[area],outages:[waiting,assigned]});
  outageScopes.set(tech.user_id,{areas:[],outages:[waiting,assigned]});
  outageScopes.set(supervisor.user_id,{areas:[],outages:[waiting]});
  workAreas.set(planner.user_id,[area]);
  workAreas.set(supervisor.user_id,['99999']);
  const range = '?from=2025-01-02&to=2025-01-02';
  await t.test('session, strict dates and account boundaries',async () => {
    await get(null,'',401);
    for(const q of ['?from=2024-02-31&to=2025-01-01','?user_id=1','?from=2025-01-01','?from=2025-01-02&to=2025-01-01'])
      await get(agent,q,400);
    assert.equal((await get(admin)).accounts.total,8);
    assert.equal((await get(admin)).outages,undefined);
  });
  await t.test('only owned reports, recorded recovery and inclusive Karachi dates',async () => {
    const data = await get(agent,range);
    assert.deepEqual(Object.keys(data).sort(),['notifications','outages']);
    assert.deepEqual(data.outages,{total:4,active:2,reported:0,restored:1,closed:1,
      average_restoration_minutes:90,trend:[{date:'2025-01-02',count:4}]});
    assert.equal((await get(outsider)).outages.reported,1);
    assert.equal((await get(outsider)).outages.average_restoration_minutes,null);
    assert.equal((await get(agent,'?from=2025-01-01&to=2025-01-01')).outages.total,0);
  });
  await t.test('dispatch availability, assignment membership and explicit scopes',async () => {
    assert.equal((await get(dispatcher)).assignments.available,1);
    await db.manager.insert('CrewAssignment',{outage_id:assigned,crew_id,assigned_by:dispatcher.user_id});
    assert.deepEqual((await get(dispatcher)).assignments,{active:1,pending:1,available:0});
    assert.equal((await get(supervisor)).outages.total,1);
    assert.equal((await get(tech)).outages.total,1);
    assert.equal((await get(tech)).assignments.active,1);
    assert.equal((await get(other)).assignments,undefined);
  });
  const args = [asset_id,crew_id,area,planner.user_id];
  await db.query(`INSERT INTO work_orders(asset_id,crew_id,service_area_id,created_by,title,instructions,priority,
    scheduled_start,scheduled_end,permit_required,status,started_at,completed_at,progress) VALUES
    ($1,$2,$3,$4,'Test','Test','high','2025-01-02 08:00Z','2025-01-02 09:00Z',false,'Scheduled',null,null,0),
    ($1,$2,$3,$4,'Test','Test','high','2025-01-02 10:00Z','2025-01-02 11:00Z',false,'Completed',
    '2025-01-02 10:00Z','2025-01-02 11:00Z',100)`,args);
  await db.query(`INSERT INTO maintenance_plans(asset_id,service_area_id,title,instructions,priority,frequency,
    next_due,anchor_day,permit_required) VALUES ($1,$2,'Test','Test','high','weekly','2025-01-02',2,false),
    ($1,$2,'Test','Test','high','weekly','2099-01-02',2,false)`,[asset_id,area]);
  await db.query(`WITH i AS (INSERT INTO asset_inspections(asset_id,crew_id,service_area_id,scheduled_by,technician_id,
    scheduled_start,scheduled_end,permit_required,status,started_at,completed_at,condition_label,condition_score)
    VALUES ($1,$2,$3,$4,$5,now()-interval '1 hour',now(),false,'Completed',now(),now(),'Good',85)
    RETURNING inspection_id) INSERT INTO inspection_items(inspection_id,prompt,result,finding)
    SELECT inspection_id,'Check','Fail','Test' FROM i`,[...args,tech.user_id]);
  await db.query("UPDATE assets SET condition_score=85 WHERE asset_id=$1",[asset_id]);
  await db.query(`INSERT INTO notifications(recipient_user_id,event_type,event_key,title,message,related_entity_type,
    related_entity_id) VALUES ($1,'inspection_assigned','1','Test','Test','inspection',1)`,[tech.user_id]);
  await t.test('maintenance scope, checklist results, due windows and personal unread count',async () => {
    const p = await get(planner);
    assert.deepEqual(p.orders,{total:2,pending:1,completed:1,overdue:1,in_progress:0});
    assert.deepEqual(p.plans,{overdue:1,upcoming:1,today:0});
    assert.equal(p.assets.scored>0,true);
    assert.equal(p.inspections.failed_checks,1);
    assert.equal(p.notifications.unread,0);
    assert.equal((await get(planner,range)).plans.upcoming,0);
    assert.equal((await get(tech)).notifications.unread,1);
    assert.equal((await get(tech)).orders.total,2);
    assert.equal((await get(tech)).plans.overdue,0);
    for (const actor of [supervisor,other]) {
      const hidden = await get(actor);
      assert.equal(hidden.orders.total,0);
      assert.equal(hidden.inspections.total,0);
      assert.equal(hidden.plans.upcoming,0);
    }
  });
  const { checkReports } = await import('./helpers/reports.js');
  await checkReports(t,api,env,{agent,tech,planner,supervisor,other,dispatcher,admin,area,asset_id});
  if (process.env.PLAYWRIGHT_MODULE) {
    const {exerciseBrowser} = await import('./e2e/dashboard.browser.mjs');
    await t.test('live dashboard filters and role links',()=>exerciseBrowser(api,env,agent,planner));
  }
  workAreas.clear();
  outageScopes.clear();
}
