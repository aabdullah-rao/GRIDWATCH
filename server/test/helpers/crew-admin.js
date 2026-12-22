import assert from 'node:assert/strict';
import db from '../../src/config/data-source.js';
import { accessCookie } from '../../src/utils/auth-cookie.js';
import { signToken } from '../../src/utils/jwt.js';
import env from '../../src/config/env.js';
import { randomUUID } from 'node:crypto';

export async function checkAdministration(t,url,fixtures) {
  const {account,getRole,area,dispatcher,activeCrew,technician,archived} = fixtures;
  const admin = await account((await getRole('Administrator')).role_id,'Crew Admin');
  const role = await getRole('Field Technician');
  const staff = name=>account(role.role_id,name);
  const first = await staff('Alpha');
  const second = await staff('Bravo');
  const third = await staff('Charlie');
  const call = async (path,body,revision,method='POST',actor=admin,headers={})=>{
    const response = await fetch(url+path,{method,body:JSON.stringify(body),headers:{
      Origin:env.FRONTEND_URL,'Content-Type':'application/json','X-GridWatch-Request':'1',
      Cookie:actor ? accessCookie+'='+await signToken(actor.user_id) : '',
      ...(revision ? {'If-Match':'"'+revision+'"'} : {}),...headers,
    }});
    const result = await response.json();
    assert.equal(response.ok,result.success);
    if (!response.ok) assert.equal(result.data,null);
    assert.doesNotMatch(JSON.stringify(result),/password|@example|private fixture/i);
    return {status:response.status,...result};
  };
  const opts = async id=>(await call('/admin-options'+(id?'?crew_id='+id:''),undefined,null,'GET')).data;
  const {today,yesterday} = await opts();
  const input = {crew_name:'Dispatch Team',crew_code:'TEST-A',home_service_area_id:area.service_area_id};
  let a,b;
  await t.test('administration gates, input, area and duplicate code',async ()=>{
    assert.equal((await call('',input,null,'POST',null)).status,401);
    assert.equal((await call('',input,null,'POST',dispatcher)).status,403);
    assert.equal((await call('/admin-options',undefined,null,'GET',dispatcher)).status,403);
    assert.equal((await call('',input,null,'POST',admin,{Origin:'https://other.test'})).status,403);
    for (const patch of [{is_active:true},{crew_code:'x'.repeat(41)},{crew_name:' '},{home_service_area_id:1}])
      assert.equal((await call('',{...input,...patch})).status,400);
    assert.equal((await call('',{...input,home_service_area_id:'99999'})).status,409);
    const result = await call('',input);
    assert.equal(result.status,201);
    a = result.data;
    assert.equal((await call('',input)).status,409);
    b = (await call('',{...input,crew_code:'TEST-B'})).data;
    const update = await call('/'+a.crew_id,{...input,crew_name:'Changed'},a.revision,'PATCH');
    assert.equal(update.status,200);
    assert.equal((await call('/'+a.crew_id,input,a.revision,'PATCH')).status,409);
    a = update.data;
  });
  const add = (crew,person,from=today,to=null)=>call('/'+crew.crew_id+'/members',
    {technician_id:person.user_id,valid_from:from,valid_to:to},crew.revision);
  await t.test('eligible profiles, invalid dates and competing crew memberships',async ()=>{
    for (const user of [admin,technician,archived]) assert.equal((await add(a,user)).status,409);
    for (const date of ['2025-02-29',yesterday]) assert.equal((await add(a,first,date)).status,400);
    const pair = await Promise.all([add(a,first),add(b,first)]);
    assert.deepEqual(pair.map(r=>r.status).sort(),[201,409]);
    if (pair[1].status===201) [a,b]=[b,a];
    a = pair.find(r=>r.status===201).data;
    assert.equal((await add(a,first)).status,409);
    assert.equal((await add(b,first)).status,409);
    assert.equal(await db.manager.countBy('TechnicianProfile',{technician_id:first.user_id}),1);
    a = (await add(a,second)).data;
  });
  const appoint = (crew,member)=>call('/'+crew.crew_id+'/leader',
    {membership_id:member.crew_membership_id},crew.revision);
  await t.test('leader races, replacement and dated membership history',async ()=>{
    const {members} = await opts(a.crew_id);
    const results = await Promise.all(members.map(member=>appoint(a,member)));
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    a = results.find(r=>r.status===200).data;
    const active = (await opts(a.crew_id)).members;
    assert.equal(active.filter(r=>r.is_crew_leader).length,1);
    a = (await appoint(a,active.find(r=>!r.is_crew_leader))).data;
    const next = (await opts(a.crew_id)).members;
    assert.equal(next.filter(r=>r.is_crew_leader).length,1);
    const member = next.find(r=>!r.is_crew_leader);
    const path = '/'+a.crew_id+'/members/'+member.crew_membership_id;
    assert.equal((await call(path,{valid_to:yesterday},a.revision,'PATCH')).status,409);
    a = (await call(path,{valid_to:today},a.revision,'PATCH')).data;
    assert.equal((await add(b,member.full_name==='Alpha'?first:second)).status,409);
    const legacy = await db.manager.save('CrewMembership',{crew_id:activeCrew.crew_id,
      technician_id:(await db.manager.findOneByOrFail('TechnicianProfile',{employee_code:'TECH-03'})).technician_id,
      valid_from:'2020-01-01'});
    const existing = await opts(activeCrew.crew_id);
    assert.equal((await appoint(existing.crew,legacy)).status,200);
    const past = await db.manager.findOneByOrFail('CrewMembership',{crew_membership_id:legacy.crew_membership_id});
    assert.equal(past.valid_to,yesterday);
    assert.equal(past.is_crew_leader,false);
  });
  await t.test('mandatory audit failure rolls back new profiles and roster changes',async ()=>{
    await db.query("ALTER TABLE audit_logs ADD CONSTRAINT test_crew CHECK(action<>'crews.add_member') NOT VALID");
    try {
      assert.equal((await add(b,third)).status,500);
      assert.equal(await db.manager.countBy('TechnicianProfile',{technician_id:third.user_id}),0);
      assert.equal((await opts(b.crew_id)).members.length,0);
    } finally { await db.query('ALTER TABLE audit_logs DROP CONSTRAINT test_crew'); }
  });
  await t.test('open assignment prevents deactivation and relocation, idle crew can deactivate',async ()=>{
    const report = await db.manager.save('Outage',{outage_reference:randomUUID(),reported_by:admin.user_id,
      current_status:'Crew Assigned',description:'Test',outage_type:'unplanned',priority:'high',severity:'major'});
    await db.manager.insert('CrewAssignment',{crew_id:a.crew_id,outage_id:report.outage_id,assigned_by:dispatcher.user_id});
    const south = await db.manager.save('ServiceArea',{area_code:'SOUTH',area_name:'Southern Area'});
    assert.equal((await call('/'+a.crew_id,{...input,home_service_area_id:south.service_area_id},a.revision,'PATCH')).status,409);
    const deactivate = c=>call('/'+c.crew_id+'/deactivate',{},c.revision);
    assert.equal((await deactivate(a)).status,409);
    assert.equal((await deactivate(b)).data.is_active,false);
    assert.equal((await add(b,third)).status,409);
    assert.ok((await db.query("SELECT 1 FROM audit_logs WHERE action='crews.deactivate' AND target_id=$1",[b.crew_id])).length);
  });
  if (process.env.PLAYWRIGHT_MODULE) {
    const {exerciseBrowser} = await import('../e2e/crew-admin.browser.mjs');
    await t.test('crew administration in Chrome',()=>exerciseBrowser(url.slice(0,-6),env,
      admin,dispatcher));
  }
}
