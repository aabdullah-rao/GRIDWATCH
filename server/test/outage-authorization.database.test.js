import { CreateAuditLogs1797897600000 } from '../src/database/proposals/1797897600000-CreateAuditLogs.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import express from 'express';
import db from '../src/config/data-source.js';
import env from '../src/config/env.js';
import { signToken } from '../src/utils/jwt.js';
import { createOutageRouter, outageGuards } from '../src/routes/outage.routes.js';
import { authorizeRegistration, ownerOverview } from '../src/services/outage-authorization.service.js';
import errorHandler from '../src/middleware/error.middleware.js';

const database = 'gridwatch_migration_test';
const origin = 'https://app.example.test';
Object.assign(env, { AUDIT_REQUIRED: false, FRONTEND_URL: origin, JWT_SECRET: randomBytes(32).toString('hex'),
  JWT_ISSUER: 'test-api', JWT_AUDIENCE: 'test-client' });

test('operation gates deny unknown operations and enforce the specific permission', () => {
  assert.throws(() => outageGuards('unknown'), TypeError);
  for (const [operation, key] of Object.entries({
    register: 'outages.create', list: 'outages.read', detail: 'outages.read',
    statusHistory: 'outages.read', assignmentHistory: 'assignments.read',
    submitReport: 'outages.submit_report', classify: 'outages.classify',
    assessment: 'outages.update_priority_severity', associate: 'outages.associate_affected_resources',
    assign: 'outages.assign_crew', reassign: 'outages.assign_crew', accept: 'assignments.accept',
    reject: 'assignments.reject', diagnose: 'outages.diagnose', repair: 'outages.repair',
  })) {
    const check = outageGuards(operation).at(-1);
    const res = { status(code) { this.code = code; return this; }, json() {} };
    check({ user: { permissions: ['users.create'] } }, res, assert.fail);
    assert.equal(res.code, 403);
    let passed = false;
    check({ user: { permissions: [key] } }, res, () => { passed = true; });
    assert.equal(passed, true);
  }
});

test('unconfigured outage router exposes no endpoints and forwards unrelated errors', () => {
  const { stack } = createOutageRouter();
  assert.deepEqual(stack.filter(layer => layer.route), []);
  assert.equal(stack.length, 1);
  const [handler] = stack;
  assert.equal(handler.handle.length, 4);
  const error = new Error('unexpected');
  let forwarded;
  handler.handle(error, {}, {}, value => { forwarded = value; });
  assert.equal(forwarded, error);
});

test('protected outage adapters share transaction, actor and approved scope', async t => {
  db.setOptions({ database });
  await db.initialize();
  const runner = db.createQueryRunner();
  const m = runner.manager;
  const guard = async r => assert.equal((await r.query('SELECT current_database() db'))[0].db, database);
  let server;
  try {
    await guard(runner);
    const count = async () => [
      await m.count('User'), await m.count('Outage'), await m.count('OutageStatusHistory'),
    ];
    const before = await count();
    await runner.startTransaction();
    try {
      const role_name = 'Consumer-Service Agent';
      const { role_id } = await m.findOneBy('Role', { role_name }) ?? await m.save('Role', { role_name });
      const makeUser = () => m.save('User', { role_id, full_name: 'Test', password_hash: 'unusable',
        email: randomUUID() + '@example.invalid' });
      const { user_id } = await makeUser();
      const peer = await makeUser();
      const grant = async permission_key => {
        const { permission_id } = await m.findOneBy('Permission', { permission_key }) ??
          await m.save('Permission', { permission_key, module: 'outages', description: 'Test' });
        const pair = { role_id, permission_id };
        await m.save('RolePermission', { ...pair });
        return pair;
      };
      const create = await grant('outages.create');
      const read = await grant('outages.read');
      const actor = { user_id, role: { role_name }, permissions: ['outages.read'] };
      assert.throws(() => ownerOverview(actor, null), { status: 403 });
      assert.throws(() => ownerOverview({ ...actor, role: { role_name: 'Administrator' } }, () => []),
        { status: 403 });
      assert.equal(await authorizeRegistration(m, peer.user_id, { reported_by: user_id }), false);
      assert.equal(await authorizeRegistration(db.manager, user_id, { reported_by: user_id }), false);
      const ids = [];
      const events = [];
      let audit = true;
      const app = express();
      // Bind the real authentication queries and nested adapter transactions to the fixture.
      t.mock.method(db, 'getRepository', entity => m.getRepository(entity));
      app.use('/outages', createOutageRouter({
        dataSource: m,
        disclosure: {
          'status-history': async (manager, { outageId, section }) => {
            const rows = await manager.findBy('OutageStatusHistory', { outage_id: outageId });
            return { complete: true, outageId, section,
              historyIds: rows.map(row => row.outage_status_history_id) };
          },
        },
        visibleIds: async (manager, id) => {
          assert.equal(manager.queryRunner, runner);
          assert.equal(id, user_id);
          return ids;
        },
        writeAudit: async (manager, event) => {
          assert.equal(manager.queryRunner, runner);
          assert.equal(manager.queryRunner.isTransactionActive, true);
          events.push(event);
          return audit;
        },
      }));
      env.AUDIT_REQUIRED = true;
      app.use('/outages/audited', createOutageRouter({ dataSource: m }));
      env.AUDIT_REQUIRED = false;
      app.use(errorHandler);
      server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const url = 'http://127.0.0.1:' + server.address().port + '/outages';
      const cookie = 'gridwatch_access=' + await signToken(user_id);
      const body = { description: 'Test', priority: 'high', severity: 'major', outage_type: 'unplanned',
        reported_by: peer.user_id };
      const request = (path, data, extra) => fetch(url + path, {
        method: data ? 'POST' : 'GET', body: JSON.stringify(data),
        headers: { cookie, Origin: origin, 'Content-Type': 'application/json', 'X-GridWatch-Request': '1', ...extra },
      });
      assert.equal((await request('', undefined, { cookie: '' })).status, 401);
      assert.equal((await request('', body, { Origin: 'https://untrusted.invalid' })).status, 403);
      assert.equal((await request('', {})).status, 400);
      assert.equal((await request('/01')).status, 400);
      assert.equal((await request('/9223372036854775807')).status, 404);
      const response = await request('', body);
      assert.equal(response.status, 201);
      const { data } = await response.json();
      assert.deepEqual(Object.keys(data).sort(), ['current_status', 'outage_id', 'outage_reference',
        'outage_type', 'priority', 'severity']);
      assert.equal(data.current_status, 'New');
      assert.deepEqual(Object.keys(events[0]).sort(), ['action', 'actorId', 'occurredAt', 'outageId']);
      assert.equal(events[0].actorId, user_id);
      assert.equal(events[0].outageId, data.outage_id);
      assert.equal(await m.countBy('OutageStatusHistory', { outage_id: data.outage_id, changed_by: user_id }), 1);
      const path = '/' + data.outage_id;
      assert.equal((await request(path)).status, 404);
      const other = await m.save('Outage', { ...body, outage_reference: randomUUID() });
      ids.push(data.outage_id, other.outage_id);
      assert.equal((await request('/' + other.outage_id)).status, 404);
      assert.equal((await request(path)).status, 200);
      const page = await (await request('')).json();
      assert.equal(page.meta.total, 1);
      assert.deepEqual(page.data.map(row => row.outage_id), [data.outage_id]);
      assert.equal(Object.hasOwn(page.data[0], 'reported_by'), false);
      await t.test('status history checks ownership before section disclosure', async () => {
        const history = await request(path + '/status-history');
        assert.equal(history.status, 200);
        const payload = await history.json();
        assert.equal(payload.data[0].to_status, 'New');
        assert.equal(Object.hasOwn(payload.data[0], 'changed_by'), false);
        assert.equal((await request('/' + other.outage_id + '/status-history')).status, 403);
        assert.equal((await request('/01/status-history')).status, 400);
      });
      // Run before transactional DDL, which holds locks on the referenced users table.
      const policy = ownerOverview(actor, () => ids);
      const { scope } = policy.authorizeList(actor);
      assert.equal(await policy.resolveOutageIds(m, Symbol()), null);
      // An independent connection cannot use a grant still pending in the fixture transaction.
      await db.transaction(async otherManager => {
        await guard(otherManager);
        await otherManager.query("SET LOCAL lock_timeout = '2s'");
        assert.equal(await authorizeRegistration(otherManager, user_id, { reported_by: user_id }), false);
        assert.equal(await policy.resolveOutageIds(otherManager, scope), null);
      });
      await t.test('protected registration uses the mandatory writer and masks database errors', async () => {
        const proposal = new CreateAuditLogs1797897600000();
        await proposal.up(runner);
        const result = await request('/audited', body);
        assert.equal(result.status, 201);
        const { data: created } = await result.json();
        const rows = await m.query('SELECT actor_id, action, target_id FROM audit_logs');
        assert.deepEqual(rows, [{ actor_id: user_id, action: 'outages.create', target_id: created.outage_id }]);
        await proposal.down(runner);
        const prior = await count();
        const failed = await request('/audited', body);
        assert.equal(failed.status, 500);
        assert.deepEqual(await failed.json(), { success: false, message: 'Internal server error.', data: null });
        assert.deepEqual(await count(), prior);
      });
      const saved = await count();
      audit = false;
      const failed = await request('', body);
      assert.equal(failed.status, 500);
      assert.deepEqual(await failed.json(), { success: false, message: 'Internal server error.', data: null });
      assert.deepEqual(await count(), saved);
      assert.equal((await m.delete('RolePermission', read)).affected, 1);
      assert.equal(await policy.resolveOutageIds(m, scope), null);
      assert.equal((await request('')).status, 403);
      assert.equal((await m.delete('RolePermission', create)).affected, 1);
      assert.equal(await authorizeRegistration(m, user_id, { reported_by: user_id }), false);
      assert.equal((await request('', body)).status, 403);
      assert.deepEqual(await count(), saved);
    } finally {
      await runner.rollbackTransaction();
    }
    assert.deepEqual(await count(), before);
  } finally {
    server?.close();
    await runner.release();
    await db.destroy();
  }
});
