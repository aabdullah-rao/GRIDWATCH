import assert from 'node:assert/strict';
import db from '../../src/config/data-source.js';
import { accessCookie } from '../../src/utils/auth-cookie.js';
import { csvCell } from '../../src/services/report.service.js';

export async function checkReports(t,api,env,actors) {
  const {agent,tech,planner,supervisor,other,dispatcher,admin,area,asset_id} = actors;
  async function request(user,path,expected=200,download=false,origin=env.FRONTEND_URL) {
    const [type,params=''] = path.split('?');
    const res = await fetch(api+'/reports/'+type+(download?'/export':'')+'?'+params,{
      method:download?'POST':'GET',body:download?'{}':undefined,
      headers:{Origin:origin,'Content-Type':'application/json','X-GridWatch-Request':'1',
        Cookie:user ? accessCookie+'='+user.token : ''},
    });
    assert.equal(res.status,expected,path);
    assert.equal(res.headers.get('cache-control'),'no-store');
    if (download && res.ok) {
      assert.match(res.headers.get('content-type'),/^text\/csv/);
      return res.text();
    }
    const result = await res.json();
    if (!res.ok) assert.equal(result.data,null);
    return result.data;
  }
  await t.test('report catalog, dates, isolated frequency and assignment history',async () => {
    await request(null,'outages',401);
    assert.deepEqual((await request(agent,'')).map(x=>x.type),['outages']);
    const data = await request(agent,'outages?from=2025-01-02&to=2025-01-02');
    assert.equal(data.summary.average_restoration_minutes,90);
    assert.deepEqual(data.frequency,[{day:'2025-01-02',count:4}]);
    assert.equal(data.distribution.length,4);
    assert.equal((await request(agent,'outages?status=Reported')).summary.total,0);
    assert.equal((await request(dispatcher,'outages')).summary.total,2);
    await db.query(`INSERT INTO assignment_history(crew_assignment_id,to_status,acted_by,reason)
      SELECT crew_assignment_id,'Pending',assigned_by,'private dispatch note' FROM crew_assignments`);
    const crews = await request(tech,'crews');
    assert.equal(crews.summary.total,1);
    assert.match(crews.rows[0].history,/^Pending /);
    assert.equal(crews.rows[0].crew_completed,0);
    assert.doesNotMatch(JSON.stringify(crews),/private dispatch note/);
    assert.equal((await request(dispatcher,'crews?area='+area)).summary.total,1);
    await request(supervisor,'crews',403);
    await request(admin,'outages',403);
    await request(agent,'orders',403,true);
    for (const q of ['page=0','status=Unknown','area=1','from=2025-02-29&to=2025-03-01','actor=1']) {
      await request(agent,'outages?'+q,400);
    }
  });
  await t.test('shared KPI calculations and filters across maintenance reports',async () => {
    assert.equal((await request(planner,'assets')).summary.scored>0,true);
    assert.equal((await request(tech,'inspections')).summary.failed_checks,1);
    assert.equal((await request(other,'inspections')).summary.total,0);
    assert.equal((await request(planner,'orders')).summary.overdue,1);
    assert.equal((await request(planner,'orders?status=Completed')).summary.total,1);
    assert.equal((await request(tech,'orders?area=99999')).summary.total,0);
    assert.equal((await request(supervisor,'orders')).summary.total,0);
    const plan = await request(planner,'maintenance');
    assert.equal(plan.summary.overdue,1);
    assert.equal(plan.summary.compliance_percent,0);
    assert.equal((await request(other,'maintenance')).summary.total,0);
    await db.query(`INSERT INTO maintenance_occurrences(plan_id,version,due_date,action,actor_id,snapshot,work_order_id)
      SELECT plan_id,1,'2025-01-02','generate',$1,'{}',work_order_id FROM maintenance_plans CROSS JOIN work_orders
      WHERE next_due='2099-01-02' AND work_orders.status='Completed'`,[planner.user_id]);
    assert.equal((await request(planner,'maintenance')).summary.compliance_percent,50);
    assert.equal((await request(tech,'maintenance')).summary.compliance_percent,100);
  });
  await t.test('filtered CSV is isolated, formula-safe and blocked on audit failure',async () => {
    for (const text of ['=1+1',' +cmd','-2','@x','\t=1','\r1','\u200b=1','\uff1d1']) {
      assert.ok(csvCell(text).startsWith("\"'"));
    }
    assert.equal(csvCell('x,"y"'),'"x,""y"""');
    await db.query("UPDATE assets SET condition_label='=1+1' WHERE asset_id=$1",[asset_id]);
    const exported = await request(planner,'assets',200,true);
    assert.ok(exported.includes("\"'=1+1\""));
    assert.equal((await request(other,'orders',200,true)).trim().split('\r\n').length,1);
    const csv = await request(agent,'outages?status=Restored',200,true);
    assert.equal(csv.trim().split('\r\n').length,2);
    assert.doesNotMatch(csv,/reported_by|description|email|Fixture/i);
    await request(agent,'outages',403,true,'https://invalid.test');
    const [event] = await db.query("SELECT actor_id FROM audit_logs WHERE action='reports.outages.export'");
    assert.equal(event.actor_id,agent.user_id);
    await db.query("ALTER TABLE audit_logs ADD CONSTRAINT test_reports CHECK(action NOT LIKE 'reports.%') NOT VALID");
    try { await request(agent,'outages',500,true); }
    finally { await db.query('ALTER TABLE audit_logs DROP CONSTRAINT test_reports'); }
  });
  await t.test('pagination retains full aggregates and exports all matching rows',async () => {
    await db.query(`INSERT INTO maintenance_plans(asset_id,service_area_id,title,instructions,priority,frequency,next_due,anchor_day,permit_required)
      SELECT $1,$2,'Test','Test','high','weekly','2099-01-01',1,false FROM generate_series(1,20)`,[asset_id,area]);
    const page = await request(planner,'maintenance?status=Upcoming&page=2');
    assert.equal(page.summary.total,21);
    assert.equal(page.rows.length,1);
    assert.equal((await request(planner,'maintenance?status=Upcoming',200,true)).trim().split('\r\n').length,22);
  });
}
