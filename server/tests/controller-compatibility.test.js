import { outageJson } from '../src/middleware/outage-json.middleware.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import env from '../src/config/env.js';
import trustedRequest from '../src/middleware/trustedRequest.middleware.js';
import errorHandler from '../src/middleware/error.middleware.js';
import * as outage from '../src/modules/outages/controllers/outage.controller.js';
import * as crew from '../src/modules/outages/controllers/crew-assignment.controller.js';
import * as diagnosis from '../src/modules/outages/controllers/diagnosis.controller.js';

const max = '9223372036854775807';
const invalid = [undefined, null, 1, Number.MAX_SAFE_INTEGER + 1, 1n, {}, ['1'], true,
  '', '0', '-1', '+1', '01', ' 1', '1 ', '1.0', '1e2', '9223372036854775808',
  '9a189708-d256-4028-9738-a7ddb6966d20'];
const user = { user_id: max };
const item = { outageId: max };
const pair = { ...item, assignmentId: max };
const target = { ...pair, diagnosisId: max };
const link = { ...item, resource: 'assets', resourceId: max };
const assessment = { priority: 'high', severity: 'major' };
const category = { root_cause_category_id: max };
const report = { ...assessment, outage_type: 'unplanned', description: 'Power interruption', reported_by: '2' };
const cases = [
  [outage.createOutageController, 'persist', {}, report],
  [outage.listOutagesController, 'authorizeList', {}],
  [outage.getOutageController, 'authorizeDetail', item],
  [outage.getOutageStatusHistoryController, 'authorizeHistory', item],
  [outage.associateAffectedResourceController, 'authorizeAssociation', link, {}],
  [outage.updateOutagePrioritySeverityController, 'authorizeAssessment', item, assessment],
  [outage.updateOutageStatusController, 'authorizeTransition', item, { to_status: 'Under Review' }],
  [outage.classifyOutageController, 'authorizeClassification', item, {}],
  [crew.getCrewAssignmentHistoryController, 'authorizeAssignmentHistory', item],
  [crew.createCrewAssignmentController, 'authorizeAssignment', item, { crew_id: max }],
  [crew.reassignCrewController, 'authorizeReassignment', pair, { crew_id: max }],
  [crew.acceptCrewAssignmentController, 'authorizeAcceptance', pair, {}],
  [crew.rejectCrewAssignmentController, 'authorizeRejection', pair, { rejection_reason: 'Unsafe site' }],
  [diagnosis.recordDiagnosisController, 'authorizeDiagnosis', pair,
    { ...category, fault_category: 'Electrical Fault', diagnosis_details: 'Transformer overheating' }],
  [diagnosis.getDiagnosisHistoryController, 'authorizeDiagnosisHistory', pair],
  [diagnosis.recordRepairActivityController, 'authorizeRepair', target, { repair_activity: 'Repaired' }],
  [diagnosis.updateRootCauseController, 'authorizeRootCause', target, category],
];

// Deliberately permissive format validators prove the shared boundary runs first.
const format = () => true;
const deps = {
  initialStatus: 'Pending', isValidId: format, isValidCrewId: format,
  isValidAssignmentId: format, isValidDiagnosisId: format,
  associations: new Map([['assets', { isValidId: format }]]),
  readStatus: async () => ({ status: 'Reported', token: 'revision' }),
};

async function invoke(handler, req) {
  const res = {
    status(code) { this.code = code; return this; },
    json(payload) { this.payload = payload; },
  };
  await handler(req, res, error => { res.error = error; });
  return res;
}

for (const [factory, gate, params, body] of cases) {
  const req = { user, params, body, headers: { 'x-user-id': '2' } };
  const build = fn => factory(gate === 'persist' ? fn : { ...deps, [gate]: fn });

  test(factory.name + ' rejects legacy, spoofed and invalid identities before dependencies', async () => {
    const handler = build(assert.fail);
    for (const actor of [undefined, {}, { id: '2' }, ...invalid.map(user_id => ({ user_id, id: '2' }))]) {
      const res = await invoke(handler, { ...req, user: actor, params: { ...params, user_id: '2' },
        query: { user_id: '2' }, body: { ...body, user_id: '2' } });
      assert.equal(res.code, 401);
      assert.equal(res.error, undefined);
    }
  });

  test(factory.name + ' accepts maximum IDs and forwards dependency errors unchanged', async () => {
    const failure = new Error('private dependency failure');
    const result = await invoke(build(async actor => {
      assert.equal(gate === 'persist' ? actor.reported_by : actor.user_id, max);
      throw failure;
    }), req);
    assert.equal(result.error, failure);
    assert.equal(result.payload, undefined);
  });

  if (gate === 'persist') continue;
  if (params.resource || gate === 'authorizeAcceptance') {
    test(factory.name + ' requires an empty parsed JSON object', async () => {
      for (const value of [undefined, null, [], true, 1, 'x', { user_id: max }]) {
        assert.equal((await invoke(build(assert.fail), { ...req, body: value })).code, 400);
      }
    });
  }
  test(factory.name + ' denies malformed decisions', async () => {
    const project = rows => rows;
    const scope = { outageId: max };
    const decisions = [null, undefined, false, { allowed: 1, scope, project }, { allowed: true },
      ...[null, false, 0, '', [], {}].map(scope => ({ allowed: true, scope, project }))];
    if (['authorizeClassification', 'authorizeTransition'].includes(gate)) {
      decisions.push({ allowed: true, scope, project });
    } else {
      decisions.push(true);
      if (body === undefined) decisions.push({ allowed: true, scope }, { allowed: true, scope, project: 1 });
    }
    for (const decision of decisions) {
      const res = await invoke(build(async () => decision), req);
      assert.equal(res.code, 403);
      assert.equal(res.error, undefined);
    }
  });

  if (params.outageId) test(factory.name + ' rejects noncanonical database IDs', async () => {
    const handler = build(assert.fail);
    for (const id of invalid) {
      for (const key of Object.keys(params).filter(key => key.endsWith('Id'))) {
        assert.equal((await invoke(handler, { ...req, params: { ...params, [key]: id } })).code, 400);
      }
      for (const key of Object.keys(body ?? {}).filter(key => key.endsWith('_id'))) {
        if (id == null && gate === 'authorizeDiagnosis') continue; // optional category
        assert.equal((await invoke(handler, { ...req, body: { ...body, [key]: id } })).code, 400);
      }
    }
  });
}

test('trusted JSON association and acceptance through isolated Express routes', async t => {
  const app = express();
  const scope = { outageId: max };
  let writes = 0;
  let mode = 'ok';
  const authorize = async actor => {
    assert.equal(actor.user_id, max);
    if (mode === 'error') throw new Error('private detail');
    return { allowed: mode !== 'deny', scope };
  };
  const commit = async () => { writes++; return 'committed'; };
  const association = outage.associateAffectedResourceController({
    ...deps, authorizeAssociation: authorize,
    associations: new Map([['assets', {
      isValidId: format, commit,
      read: async () => ({ outageExists: mode !== 'missing', resourceExists: true, linked: false, token: 'v' }),
    }]]),
  });
  const acceptance = crew.acceptCrewAssignmentController({
    ...deps, authorizeAcceptance: authorize, commitAcceptance: commit,
    readAcceptance: async () => mode === 'missing' ? null : { ...pair, status: 'Pending', token: 'v' },
  });
  app.use(outageJson, trustedRequest, (req, res, next) => { req.user = user; next(); });
  app.post('/api/outages/:outageId/affected/:resource/:resourceId', association);
  app.post('/api/outages/:outageId/crew-assignments/:assignmentId/accept', acceptance);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api/outages/' + max;
  for (const path of ['/affected/assets/' + max, '/crew-assignments/' + max + '/accept']) {
    const headers = { Origin: env.FRONTEND_URL, 'Content-Type': 'application/json', 'X-GridWatch-Request': '1' };
    const send = async (body, overrides = {}) => fetch(base + path, {
      method: 'POST', body, headers: { ...headers, ...overrides },
    });
    mode = 'ok';
    for (const key of ['Origin', 'X-GridWatch-Request']) {
      const value = headers[key];
      delete headers[key];
      assert.equal((await send('{}')).status, 403);
      headers[key] = value;
    }
    const before = writes;
    assert.equal((await send('{}')).status, 200);
    for (const [chunk, expected] of [['', 400], ['{}', 200]]) {
      const response = await fetch(base + path, {
        method: 'POST', headers, duplex: 'half',
        body: new ReadableStream({ start(controller) {
          if (chunk) controller.enqueue(Buffer.from(chunk));
          controller.close();
        } }),
      });
      assert.equal(response.status, expected);
    }
    for (const body of [undefined, 'null', '[]', '1', '"x"', 'false', '{', '{"actor":"2"}', '{"x":1}']) {
      assert.equal((await send(body)).status, 400, String(body));
    }
    for (const override of [{ Origin: 'https://untrusted.invalid' }, { 'X-GridWatch-Request': '0' }]) {
      assert.equal((await send('{}', override)).status, 403);
    }
    assert.equal((await send('{}', { 'Content-Type': 'text/plain' })).status, 400);
    for (const [state, status] of [['deny', 403], ['missing', 404], ['error', 500]]) {
      mode = state;
      const response = await send('{}');
      assert.equal(response.status, status);
      const payload = await response.json();
      assert.equal(payload.data, null);
      if (status === 500) assert.equal(payload.message, 'Internal server error.');
    }
    assert.equal(writes, before + 2);
  }
});
