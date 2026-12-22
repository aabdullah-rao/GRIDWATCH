import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { accessCookie } from '../src/utils/auth-cookie.js';
import db from '../src/config/data-source.js';
import env from '../src/config/env.js';
import { signToken } from '../src/utils/jwt.js';
import { seedPermissions } from '../src/database/seeds/permissions.seed.js';
import { isolatedPostgres } from './helpers/isolated-postgres.js';

const origin = 'https://registration.example.test';
Object.assign(env, {
  FRONTEND_URL: origin, LOGIN_RATE_LIMIT: 30, AUDIT_REQUIRED: false, JWT_SECRET: randomBytes(32).toString('hex'),
  JWT_ISSUER: 'test-api', JWT_AUDIENCE: 'test-client',
});
const { default: app } = await import('../src/app.js');

test('approved registration on isolated PostgreSQL', { timeout: 180000 }, async t => {
  await isolatedPostgres(async options => {
    db.setOptions({ ...options, username: options.user, extra: options });
    await db.initialize();
    let server;
    try {
      const [connection] = await db.query('SELECT current_database() AS db, inet_server_port() AS port');
      assert.deepEqual(connection,{db:'gridwatch_migration_test',port:options.port});
      await db.runMigrations();
      await seedPermissions(db.manager);
      const staff = async role_name=>{
        const {role_id}=await db.manager.findOneByOrFail('Role',{role_name});
        const {user_id}=await db.manager.save('User',{role_id,full_name:'Existing account',
          email:randomUUID()+'@example.test',password_hash:'unused'});
        return {user_id,token:await signToken(user_id)};
      };
      const admin=await staff('Administrator');
      const other=await staff('Dispatcher');
      server=app.listen(0,'127.0.0.1');
      await once(server,'listening');
      const api='http://127.0.0.1:'+server.address().port+'/api';
      const email=()=>randomUUID()+'@example.test';
      const password=randomBytes(24).toString('hex');
      const role_name='Field Technician';
      const request={email:email(),full_name:'Example Staff',role_name:'Dispatcher'};
      const signup={email:request.email,role_name,password};
      const post=async(path,body,actor,expected,headers={})=>{
        const res=await fetch(api+path,{method:body?'POST':'GET',body:JSON.stringify(body),
          headers:{Origin:env.FRONTEND_URL,'Content-Type':'application/json','X-GridWatch-Request':'1',
            Cookie:actor?accessCookie+'='+actor.token:'',...headers}});
        assert.equal(res.headers.get('cache-control'),'no-store');
        if (expected) assert.equal(res.status,expected,path);
        const result=await res.json();
        assert.equal(result.success,res.ok);
        if (!res.ok) assert.equal(result.data,null);
        return {status:res.status,data:result.data,cookie:res.headers.has('set-cookie')};
      };
      const path='/registration/requests';
      const complete='/registration/complete';
      const lookup=async address=>(await db.query('SELECT request_id,status FROM employee_registration_requests WHERE email=$1 ORDER BY request_id DESC',[address]))[0].request_id;
      const approve=async address=>(await post(path+'/'+await lookup(address)+'/approve',{role_name},admin,200)).data.token;
      await t.test('trusted requests, Administrator exclusion, duplicate requests and pending sign-in',async()=>{
        await post(path,request,null,403,{Origin:'https://wrong.test'});
        await post(path,{...request,role_name:'Administrator'},null,400);
        await post(path,{...request,approved:true},null,400);
        await post(path,{...request,email:'bad'},null,400);
        await Promise.all([1,2].map(()=>post(path,request,null,202)));
        assert.equal((await db.query('SELECT request_id FROM employee_registration_requests')).length,1);
        await post('/auth/login',signup,null,401);
        await post(complete,{...signup,token:randomBytes(32).toString('hex')},null,400);
        await post(path,undefined,null,401);
        await post(path,undefined,other,403);
      });
      await t.test('protected decisions, rejected and revoked invitations',async()=>{
        const address=email();
        await post(path,{...request,email:address},null,202);
        const action=path+'/'+await lookup(address);
        await post(action+'/approve',{role_name},other,403);
        await post(action+'/approve',{role_name:'Administrator'},admin,400);
        await post(action+'/reject',{},admin,200);
        await post(action+'/approve',{role_name},admin,409);
        await post(path,{...request,email:address},null,202);
        const token=await approve(address);
        await post(path+'/'+await lookup(address)+'/revoke',{},admin,200);
        await post(complete,{...signup,email:address,token},null,400);
      });
      await t.test('approved role binding, concurrent redemption, password verification and audit',async()=>{
        const token=await approve(request.email);
        const row=(await db.query("SELECT * FROM employee_registration_requests WHERE status='Approved'"))[0];
        assert.equal(row.token_hash.length,32);
        assert.ok(!JSON.stringify(row).includes(token));
        const list=await post(path+'?status=Approved',undefined,admin,200);
        assert.ok(!JSON.stringify(list.data).includes(token) && !JSON.stringify(list.data).includes('token_hash'));
        const input={...signup,token};
        await post(complete,{...input,email:email()},null,400);
        await post(complete,{...input,role_name:request.role_name},null,400);
        await post(complete,{...input,role_name:'Administrator'},null,400);
        await post(complete,{...input,password:'short'},null,400);
        const results=await Promise.all([post(complete,input),post(complete,input)]);
        assert.deepEqual(results.map(r=>r.status).sort(),[201,400]);
        await post(complete,input,null,400);
        await post('/auth/login',{...signup,role_name:'Dispatcher'},null,401);
        const login=await post('/auth/login',signup,null,200);
        assert.ok(login.cookie);
        assert.equal(login.data.user.role.role_name,role_name);
        const [saved]=await db.query("SELECT account_id,token_hash,used_at FROM employee_registration_requests WHERE status='Completed'");
        assert.equal(saved.account_id,login.data.user.user_id);
        assert.ok(saved.used_at && saved.token_hash===null);
        const audit=await db.query("SELECT action FROM audit_logs WHERE actor_id=$1 AND target_id=$2 AND action='users.create'",[admin.user_id,saved.account_id]);
        assert.equal(audit.length,1);
        await post(path,request,null,202);
        assert.equal((await db.query('SELECT request_id FROM employee_registration_requests WHERE email=$1',[request.email])).length,1);
      });
      await t.test('expiry, approval revocation and mandatory audit rollback',async()=>{
        const address=email();
        await post(path,{...request,email:address},null,202);
        const input={...signup,email:address,token:await approve(address)};
        await db.query("UPDATE employee_registration_requests SET approved_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE email=$1",[address]);
        await post(complete,input,null,400);
        await post(path,{...request,email:address},null,202);
        input.token=await approve(address);
        await db.manager.update('User',{user_id:admin.user_id},{is_active:false});
        await post(complete,input,null,400);
        await db.manager.update('User',{user_id:admin.user_id},{is_active:true});
        await db.query("ALTER TABLE audit_logs ADD CONSTRAINT fail_registration CHECK(action<>'registration.complete') NOT VALID");
        try {
          await post(complete,input,null,500);
          assert.equal(await db.manager.countBy('User',{email:address}),0);
        } finally {await db.query('ALTER TABLE audit_logs DROP CONSTRAINT fail_registration');}
        await post(complete,input,null,201);
      });
      if (process.env.PLAYWRIGHT_MODULE) {
        const {exerciseBrowser}=await import('./e2e/registration.browser.mjs');
        await t.test('request, private delivery, signup and sign-in in Chrome',()=>exerciseBrowser(api,env,admin));
      }
      await t.test('rate limiting',async()=>{
        for(let i=0;i<=env.LOGIN_RATE_LIMIT;i++){
          const result=await post(path,request);
          if (result.status===429) return;
          assert.equal(result.status,202);
        }
        assert.fail('Expected rate limit');
      });
    } finally {
      if (server) await new Promise(resolve=>server.close(resolve));
      await db.destroy();
    }
  });
});
