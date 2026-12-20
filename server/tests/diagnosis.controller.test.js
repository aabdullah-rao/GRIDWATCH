import test from 'node:test';
import assert from 'node:assert/strict';
import {
  recordDiagnosisController, recordRepairActivityController, updateRootCauseController,
  getDiagnosisHistoryController,
} from '../src/modules/outages/controllers/diagnosis.controller.js';

const user = { user_id: '7' };
const outageId = 'outage-ref';
const assignmentId = 'assignment-ref';
const scope = Symbol('authorized pair');
const token = Symbol('revision');
const context = { outageId, assignmentId, token, assignmentStatus: 'Accepted' };
const body = {
  fault_category: ' Electrical Fault ',
  diagnosis_details: ' Transformer overheating detected ',
};
const request = { user, params: { outageId, assignmentId }, body };

const historyRequest = { user, params: { outageId, assignmentId } };
const historyGrant = { allowed: true, scope, project: entries => entries };

function historyFixture(t, read, grant = historyGrant) {
  const authorizeDiagnosisHistory = t.mock.fn(async () => grant);
  const readDiagnosisHistory = t.mock.fn(read);
  const handler = getDiagnosisHistoryController({
    isValidId: id => id === outageId,
    isValidAssignmentId: id => id === assignmentId,
    authorizeDiagnosisHistory, readDiagnosisHistory,
  });
  const res = makeResponse();
  const run = (req = historyRequest, next = assert.fail) => handler(req, res, next);
  return { run, res, authorizeDiagnosisHistory, readDiagnosisHistory };
}

test('diagnosis history reads the authorized pair and returns permitted categories and times', async (t) => {
  const diagnosis = {
    fault_category: 'Electrical Fault', root_cause_category_id: 3,
    diagnosis_details: 'Overheating', arrived_at: '2026-12-17T09:00:00Z',
    diagnosed_at: '2026-12-17T09:15:00Z',
  };
  const repair = {
    repair_activity: 'Replaced connector', repair_started_at: '2026-12-17T10:00:00Z',
    repair_completed_at: '2026-12-17T10:30:00Z',
  };
  const entries = [diagnosis, repair, { diagnosis_details: 'hidden' }];
  const f = historyFixture(t, async () => ({ outageId, assignmentId, entries }), {
    ...historyGrant, project: rows => rows.slice(0, 2),
  });
  await f.run();
  assert.deepEqual(f.authorizeDiagnosisHistory.mock.calls[0].arguments, [user, outageId, assignmentId]);
  assert.deepEqual(f.readDiagnosisHistory.mock.calls[0].arguments, [outageId, assignmentId, scope]);
  assert.equal(f.res.statusCode, 200);
  assert.deepEqual(f.res.body, {
    success: true, message: 'Diagnosis and repair history retrieved.', data: [diagnosis, repair],
  });
});

test('diagnosis history is read-only and strips identities, nested objects and private fields', async (t) => {
  const row = Object.freeze({
    outage_id: outageId, crew_assignment_id: assignmentId, recorded_by: 7, acted_by: 8,
    technician: 'private', customer_phone: 'private', diagnosis_details: { name: 'private' },
    root_cause_category_id: '3', repair_activity: 'Connector replaced',
  });
  const entries = Object.freeze([row]);
  const f = historyFixture(t, async () => ({ outageId, assignmentId, entries }));
  await f.run();
  assert.equal(f.readDiagnosisHistory.mock.callCount(), 1);
  assert.deepEqual(f.res.body.data, [{ root_cause_category_id: '3', repair_activity: 'Connector replaced' }]);
});

test('diagnosis history returns an empty array for an accessible assignment without records', async (t) => {
  const f = historyFixture(t, async () => ({ outageId, assignmentId, entries: [] }));
  await f.run();
  assert.equal(f.res.statusCode, 200);
  assert.deepEqual(f.res.body.data, []);
});

for (const [label, input, status] of [
  ['missing identity', { user: undefined }, 401],
  ['invalid outage', { params: { outageId: 'bad', assignmentId } }, 400],
  ['invalid assignment', { params: { outageId, assignmentId: 'bad' } }, 400],
  ['request body', { body }, 400],
  ['query overrides', { query: { includeActors: true } }, 400],
]) {
  test('diagnosis history rejects ' + label + ' before access', async (t) => {
    const f = historyFixture(t, assert.fail);
    await f.run({ ...historyRequest, ...input });
    assert.equal(f.res.statusCode, status);
    assert.equal(f.authorizeDiagnosisHistory.mock.callCount(), 0);
    assert.equal(f.readDiagnosisHistory.mock.callCount(), 0);
  });
}

test('diagnosis history requires permission, scope and a safe projection', async (t) => {
  for (const grant of [{ ...historyGrant, allowed: false }, { allowed: true, scope },
    { ...historyGrant, scope: null }]) {
    const f = historyFixture(t, assert.fail, grant);
    await f.run();
    assert.equal(f.res.statusCode, 403);
    assert.equal(f.readDiagnosisHistory.mock.callCount(), 0);
  }
});

test('diagnosis history hides missing and mismatched records', async (t) => {
  for (const result of [null, { outageId: 'other', assignmentId }, { outageId, assignmentId: 'other' },
    { outageId, assignmentId, entries: [{ crew_assignment_id: 'other' }] },
    { outageId, assignmentId, entries: [{ outage_id: 'other' }] }]) {
    const f = historyFixture(t, async () => result);
    await f.run();
    assert.equal(f.res.statusCode, 404);
    assert.equal(f.res.body.data, null);
  }
});

test('diagnosis history forwards storage failures without sending a response', async (t) => {
  const failure = new Error('Read failed');
  const f = historyFixture(t, async () => { throw failure; });
  const next = t.mock.fn();
  await f.run(historyRequest, next);
  assert.equal(next.mock.callCount(), 1);
  assert.equal(next.mock.calls[0].arguments[0], failure);
  assert.equal(f.res.statusCode, undefined);
});

function fixture(t, overrides = {}) {
  const deps = {
    isValidId: id => id === outageId,
    isValidAssignmentId: id => id === assignmentId,
    authorizeDiagnosis: t.mock.fn(async () => ({ allowed: true, scope })),
    readDiagnosisContext: t.mock.fn(async () => context),
    validateCategories: t.mock.fn(async () => true),
    commitDiagnosis: t.mock.fn(async () => 'committed'),
    ...overrides,
  };
  const handler = recordDiagnosisController(deps);
  const res = makeResponse();
  const run = (req = request, next = assert.fail) => handler(req, res, next);
  return { ...deps, res, run };
}

function makeResponse() {
  return {
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; },
  };
}

test('records only the diagnosis for the verified technician and scoped assignment', async (t) => {
  const f = fixture(t);
  const arrived_at = '2026-12-17T09:00:00Z';
  const diagnosed_at = '2026-12-17T09:15:00Z';
  await f.run({ ...request, body: { ...body, arrived_at, diagnosed_at, root_cause_category_id: 3 } });
  assert.deepEqual(f.authorizeDiagnosis.mock.calls[0].arguments, [user, outageId, assignmentId]);
  assert.deepEqual(f.readDiagnosisContext.mock.calls[0].arguments, [outageId, assignmentId, scope]);
  assert.deepEqual(f.validateCategories.mock.calls[0].arguments, ['Electrical Fault', 3, scope]);
  assert.equal(f.commitDiagnosis.mock.callCount(), 1);
  assert.deepEqual(f.commitDiagnosis.mock.calls[0].arguments, [{
    outage_id: outageId, crew_assignment_id: assignmentId, recorded_by: user.user_id,
    fault_category: 'Electrical Fault', root_cause_category_id: 3,
    diagnosis_details: 'Transformer overheating detected', arrived_at, diagnosed_at,
  }, token, scope]);
  assert.equal(f.res.statusCode, 201);
  assert.deepEqual(f.res.body, {
    success: true, message: 'Diagnosis recorded.', data: { diagnosed_at },
  });
});

test('uses the service timestamp when diagnosis time is omitted', async (t) => {
  const f = fixture(t);
  await f.run();
  assert.ok(Number.isFinite(Date.parse(f.res.body.data.diagnosed_at)));
  assert.equal(f.commitDiagnosis.mock.calls[0].arguments[0].diagnosed_at, f.res.body.data.diagnosed_at);
});

for (const [label, input, status] of [
  ['missing authentication', { user: undefined }, 401],
  ['invalid outage ID', { params: { outageId: 'bad', assignmentId } }, 400],
  ['invalid assignment ID', { params: { outageId, assignmentId: 'bad' } }, 400],
  ['missing assignment ID', { params: { outageId } }, 400],
  ['missing details', { body: { fault_category: body.fault_category } }, 400],
  ['missing fault category', { body: { diagnosis_details: body.diagnosis_details } }, 400],
  ['blank category', { body: { ...body, fault_category: ' ' } }, 400],
  ['invalid arrival time', { body: { ...body, arrived_at: 'bad' } }, 400],
  ['invalid diagnosis time', { body: { ...body, diagnosed_at: 123 } }, 400],
  ['actor spoofing', { body: { ...body, recorded_by: 999 } }, 400],
  ['assignment override', { body: { ...body, crew_assignment_id: 'other' } }, 400],
  ['outage status change', { body: { ...body, to_status: 'Repair In Progress' } }, 400],
  ['repair updates', { body: { ...body, repair_activity: 'override' } }, 400],
  ['query overrides', { query: { status: 'Closed' } }, 400],
]) {
  test('diagnosis rejects ' + label + ' before accessing records', async (t) => {
    const f = fixture(t);
    await f.run({ ...request, ...input });
    assert.equal(f.res.statusCode, status);
    assert.equal(f.res.body.data, null);
    assert.equal(f.readDiagnosisContext.mock.callCount(), 0);
    assert.equal(f.commitDiagnosis.mock.callCount(), 0);
  });
}

test('diagnosis requires technician authorization and a record scope', async (t) => {
  for (const grant of [{ allowed: false, scope }, { allowed: true }]) {
    const f = fixture(t, { authorizeDiagnosis: async () => grant });
    await f.run();
    assert.equal(f.res.statusCode, 403);
    assert.equal(f.readDiagnosisContext.mock.callCount(), 0);
    assert.equal(f.commitDiagnosis.mock.callCount(), 0);
  }
});

for (const [label, record] of [
  ['missing outage or assignment', null],
  ['assignment from another outage', { ...context, outageId: 'other' }],
  ['mismatched assignment', { ...context, assignmentId: 'other' }],
]) {
  test('diagnosis returns 404 for ' + label, async (t) => {
    const f = fixture(t, { readDiagnosisContext: async () => record });
    await f.run();
    assert.equal(f.res.statusCode, 404);
    assert.equal(f.validateCategories.mock.callCount(), 0);
    assert.equal(f.commitDiagnosis.mock.callCount(), 0);
  });
}

test('diagnosis rejects invalid category references', async (t) => {
  const f = fixture(t, { validateCategories: async () => false });
  await f.run({ ...request, body: { ...body, root_cause_category_id: 'unknown' } });
  assert.equal(f.res.statusCode, 400);
  assert.equal(f.commitDiagnosis.mock.callCount(), 0);
});

test('diagnosis returns 409 without retrying a stale write', async (t) => {
  const f = fixture(t, { commitDiagnosis: t.mock.fn(async () => 'conflict') });
  await f.run();
  assert.equal(f.res.statusCode, 409);
  assert.equal(f.commitDiagnosis.mock.callCount(), 1);
});

test('diagnosis forwards failures without reporting a successful write', async (t) => {
  const failure = new Error('Storage failure');
  const fail = async () => { throw failure; };
  for (const overrides of [
    { readDiagnosisContext: fail }, { readDiagnosisContext: async () => ({ ...context, token: null }) },
    { validateCategories: fail }, { commitDiagnosis: fail }, { commitDiagnosis: async () => undefined },
  ]) {
    const f = fixture(t, overrides);
    const next = t.mock.fn();
    await f.run(request, next);
    if (!overrides.commitDiagnosis) assert.equal(f.commitDiagnosis.mock.callCount(), 0);
    assert.equal(next.mock.callCount(), 1);
    const error = next.mock.calls[0].arguments[0];
    assert.ok(error instanceof Error);
    if (Object.values(overrides).includes(fail)) assert.equal(error, failure);
    assert.equal(f.res.statusCode, undefined);
  }
});

const diagnosisId = 'diagnosis-ref';
const target = { outageId, assignmentId, diagnosisId };
const stored = Object.freeze({ ...target, ...body, token, assignmentStatus: 'Accepted' });

const categoryRequest = { user, params: target, body: { root_cause_category_id: 3 } };

function rootCauseFixture(t, overrides = {}) {
  const deps = {
    isValidId: id => id === outageId,
    isValidAssignmentId: id => id === assignmentId,
    isValidDiagnosisId: id => id === diagnosisId,
    authorizeRootCause: t.mock.fn(async () => ({ allowed: true, scope })),
    readRootCauseContext: t.mock.fn(async () => stored),
    validateCategories: t.mock.fn(async () => true),
    commitRootCause: t.mock.fn(async () => 'committed'),
    ...overrides,
  };
  const handler = updateRootCauseController(deps);
  const res = makeResponse();
  const run = (req = categoryRequest, next = assert.fail) => handler(req, res, next);
  return { ...deps, res, run };
}

test('root-cause updates send only the new reference and preserve diagnosis and repair data', async (t) => {
  const existing = Object.freeze({ ...stored, root_cause_category_id: 2, repair_activity: 'Inspected' });
  const f = rootCauseFixture(t, { readRootCauseContext: t.mock.fn(async () => existing) });
  await f.run();
  assert.deepEqual(f.authorizeRootCause.mock.calls[0].arguments, [user, target]);
  assert.deepEqual(f.readRootCauseContext.mock.calls[0].arguments, [target, scope]);
  assert.deepEqual(f.validateCategories.mock.calls[0].arguments, ['Electrical Fault', 3, scope]);
  assert.equal(f.commitRootCause.mock.callCount(), 1);
  assert.deepEqual(f.commitRootCause.mock.calls[0].arguments, [target, 3, user.user_id, token, scope]);
  assert.equal(f.res.statusCode, 200);
  assert.deepEqual(f.res.body, { success: true, message: 'Root-cause category updated.', data: null });
});

for (const [label, input, status] of [
  ['missing identity', { user: undefined }, 401],
  ['invalid outage ID', { params: { ...target, outageId: 'bad' } }, 400],
  ['invalid assignment ID', { params: { ...target, assignmentId: 'bad' } }, 400],
  ['invalid diagnosis ID', { params: { ...target, diagnosisId: 'bad' } }, 400],
  ['empty patch', { body: {} }, 400],
  ['clearing the reference', { body: { root_cause_category_id: null } }, 400],
  ['blank reference', { body: { root_cause_category_id: ' ' } }, 400],
  ['nested input', { body: { root_cause_category_id: { status: 'Closed' } } }, 400],
  ['query overrides', { query: { recorded_by: 999 } }, 400],
]) {
  test('root-cause update rejects ' + label + ' before access', async (t) => {
    const f = rootCauseFixture(t);
    await f.run({ ...categoryRequest, ...input });
    assert.equal(f.res.statusCode, status);
    assert.equal(f.authorizeRootCause.mock.callCount(), 0);
    assert.equal(f.commitRootCause.mock.callCount(), 0);
  });
}

test('root-cause update blocks actor spoofing, unrelated changes and outage transitions', async (t) => {
  for (const field of ['recorded_by', 'diagnosis_details', 'fault_category', 'repair_activity', 'to_status']) {
    const f = rootCauseFixture(t);
    await f.run({ ...categoryRequest, body: { ...categoryRequest.body, [field]: 'override' } });
    assert.equal(f.res.statusCode, 400);
    assert.equal(f.commitRootCause.mock.callCount(), 0);
  }
});

test('root-cause update requires technician permission and scope', async (t) => {
  for (const grant of [{ allowed: false, scope }, { allowed: true }]) {
    const f = rootCauseFixture(t, { authorizeRootCause: async () => grant });
    await f.run();
    assert.equal(f.res.statusCode, 403);
    assert.equal(f.readRootCauseContext.mock.callCount(), 0);
    assert.equal(f.commitRootCause.mock.callCount(), 0);
  }
});

test('root-cause update hides missing and mismatched records', async (t) => {
  for (const record of [null, { ...stored, outageId: 'other' },
    { ...stored, assignmentId: 'other' }, { ...stored, diagnosisId: 'other' }]) {
    const f = rootCauseFixture(t, { readRootCauseContext: async () => record });
    await f.run();
    assert.equal(f.res.statusCode, 404);
    assert.equal(f.validateCategories.mock.callCount(), 0);
    assert.equal(f.commitRootCause.mock.callCount(), 0);
  }
});

test('root-cause update rejects a category not approved for the stored fault', async (t) => {
  const f = rootCauseFixture(t, { validateCategories: async () => false });
  await f.run();
  assert.equal(f.res.statusCode, 400);
  assert.equal(f.commitRootCause.mock.callCount(), 0);
});

test('root-cause conflict returns 409 without retrying', async (t) => {
  const f = rootCauseFixture(t, { commitRootCause: t.mock.fn(async () => 'conflict') });
  await f.run();
  assert.equal(f.res.statusCode, 409);
  assert.equal(f.commitRootCause.mock.callCount(), 1);
});

test('root-cause update forwards failures without reporting success', async (t) => {
  const fail = async () => { throw new Error('Storage failed'); };
  for (const overrides of [
    { readRootCauseContext: fail }, { readRootCauseContext: async () => ({ ...stored, token: null }) },
    { validateCategories: fail }, { commitRootCause: fail }, { commitRootCause: async () => undefined },
  ]) {
    const f = rootCauseFixture(t, overrides);
    const next = t.mock.fn();
    await f.run(categoryRequest, next);
    if (!overrides.commitRootCause) assert.equal(f.commitRootCause.mock.callCount(), 0);
    assert.equal(next.mock.callCount(), 1);
    assert.ok(next.mock.calls[0].arguments[0] instanceof Error);
    assert.equal(f.res.statusCode, undefined);
  }
});

const repairRequest = { user, params: target, body: { repair_activity: ' Replaced connector ' } };

function repairFixture(t, overrides = {}) {
  const deps = {
    isValidId: id => id === outageId,
    isValidAssignmentId: id => id === assignmentId,
    isValidDiagnosisId: id => id === diagnosisId,
    authorizeRepair: t.mock.fn(async () => ({ allowed: true, scope })),
    readRepairContext: t.mock.fn(async () => stored),
    commitRepair: t.mock.fn(async () => 'committed'),
    ...overrides,
  };
  const handler = recordRepairActivityController(deps);
  const res = makeResponse();
  const run = (req = repairRequest, next = assert.fail) => handler(req, res, next);
  return { ...deps, res, run };
}

test('records only the repair with verified actor and revision, preserving diagnosis and outage state', async (t) => {
  const f = repairFixture(t);
  const times = {
    repair_started_at: '2026-12-17T15:00:00+05:00',
    repair_completed_at: '2026-12-17T10:30:00Z',
  };
  await f.run({ ...repairRequest, body: { ...repairRequest.body, ...times } });
  assert.deepEqual(f.authorizeRepair.mock.calls[0].arguments, [user, target]);
  assert.deepEqual(f.readRepairContext.mock.calls[0].arguments, [target, scope]);
  assert.equal(f.commitRepair.mock.callCount(), 1);
  assert.deepEqual(f.commitRepair.mock.calls[0].arguments, [
    target, { repair_activity: 'Replaced connector', ...times }, user.user_id, token, scope,
  ]);
  assert.equal(f.res.statusCode, 201);
  assert.deepEqual(f.res.body, { success: true, message: 'Repair activity recorded.', data: null });
});

test('repair timestamps are optional and omitted values do not clear stored times', async (t) => {
  for (const times of [{}, { repair_started_at: '2026-12-17T10:00:00Z' },
    { repair_completed_at: '2026-12-17T10:30:00Z' }]) {
    const f = repairFixture(t);
    await f.run({ ...repairRequest, body: { ...repairRequest.body, ...times } });
    assert.equal(f.res.statusCode, 201);
    assert.deepEqual(f.commitRepair.mock.calls[0].arguments[1], { repair_activity: 'Replaced connector', ...times });
  }
});

for (const [label, input, status] of [
  ['missing authentication', { user: undefined }, 401],
  ['invalid outage ID', { params: { ...target, outageId: 'bad' } }, 400],
  ['invalid assignment ID', { params: { ...target, assignmentId: 'bad' } }, 400],
  ['invalid diagnosis ID', { params: { ...target, diagnosisId: 'bad' } }, 400],
  ['query overrides', { query: { status: 'Closed' } }, 400],
]) {
  test('repair rejects ' + label + ' before access', async (t) => {
    const f = repairFixture(t);
    await f.run({ ...repairRequest, ...input });
    assert.equal(f.res.statusCode, status);
    assert.equal(f.authorizeRepair.mock.callCount(), 0);
    assert.equal(f.commitRepair.mock.callCount(), 0);
  });
}

for (const [label, fields] of [
  ['missing description', { repair_activity: undefined }],
  ['blank description', { repair_activity: '  ' }],
  ['invalid description', { repair_activity: 4 }],
  ['invalid start', { repair_started_at: 'bad' }],
  ['invalid completion', { repair_completed_at: 123 }],
  ['completion before start', {
    repair_started_at: '2026-12-17T11:00:00Z', repair_completed_at: '2026-12-17T10:00:00Z',
  }],
  ['actor spoofing', { recorded_by: 999 }],
  ['diagnosis edits', { diagnosis_details: 'overwrite' }],
  ['category edits', { fault_category: 'overwrite' }],
  ['root cause edits', { root_cause_category_id: 3 }],
  ['restoration', { to_status: 'Restored' }],
  ['closure', { status: 'Closed' }],
]) {
  test('repair prevents ' + label, async (t) => {
    const f = repairFixture(t);
    await f.run({ ...repairRequest, body: { ...repairRequest.body, ...fields } });
    assert.equal(f.res.statusCode, 400);
    assert.equal(f.res.body.data, null);
    assert.equal(f.commitRepair.mock.callCount(), 0);
  });
}

test('repair requires technician permission and record scope before reading', async (t) => {
  for (const grant of [{ allowed: false, scope }, { allowed: true }]) {
    const f = repairFixture(t, { authorizeRepair: async () => grant });
    await f.run();
    assert.equal(f.res.statusCode, 403);
    assert.equal(f.readRepairContext.mock.callCount(), 0);
    assert.equal(f.commitRepair.mock.callCount(), 0);
  }
});

for (const [label, result] of [
  ['missing records', null],
  ['wrong outage', { ...stored, outageId: 'other' }],
  ['wrong assignment', { ...stored, assignmentId: 'other' }],
  ['wrong diagnosis', { ...stored, diagnosisId: 'other' }],
]) {
  test('repair returns 404 for ' + label, async (t) => {
    const f = repairFixture(t, { readRepairContext: async () => result });
    await f.run();
    assert.equal(f.res.statusCode, 404);
    assert.equal(f.commitRepair.mock.callCount(), 0);
  });
}

test('repair returns 409 without retrying a stale write', async (t) => {
  const f = repairFixture(t, { commitRepair: t.mock.fn(async () => 'conflict') });
  await f.run();
  assert.equal(f.res.statusCode, 409);
  assert.equal(f.commitRepair.mock.callCount(), 1);
});

test('repair forwards read and write failures without reporting success', async (t) => {
  const failure = new Error('Storage failure');
  const fail = async () => { throw failure; };
  for (const overrides of [
    { readRepairContext: fail }, { readRepairContext: async () => ({ ...stored, token: null }) },
    { commitRepair: fail }, { commitRepair: async () => undefined },
  ]) {
    const f = repairFixture(t, overrides);
    const next = t.mock.fn();
    await f.run(repairRequest, next);
    if (overrides.readRepairContext) assert.equal(f.commitRepair.mock.callCount(), 0);
    assert.equal(next.mock.callCount(), 1);
    const error = next.mock.calls[0].arguments[0];
    assert.ok(error instanceof Error);
    if (Object.values(overrides).includes(fail)) assert.equal(error, failure);
    assert.equal(f.res.statusCode, undefined);
  }
});

for (const [name, setup, input, read, write] of [
  ['diagnosis', fixture, request, 'readDiagnosisContext', 'commitDiagnosis'],
  ['repair', repairFixture, repairRequest, 'readRepairContext', 'commitRepair'],
  ['root cause', rootCauseFixture, categoryRequest, 'readRootCauseContext', 'commitRootCause'],
]) {
  test(name + ' requires stored acceptance before writing', async (t) => {
    for (const assignmentStatus of [undefined, null, 'Pending', 'Rejected', 'Withdrawn', 'Completed', ['Accepted']]) {
      const f = setup(t, { [read]: async () => ({ ...stored, assignmentStatus }) });
      await f.run(input);
      assert.equal(f.res.statusCode, 409);
      assert.equal(f[write].mock.callCount(), 0);
    }
  });

  test(name + ' rejects assignment status claims in the body', async (t) => {
    const f = setup(t);
    await f.run({ ...input, body: { ...input.body, assignmentStatus: 'Accepted' } });
    assert.equal(f.res.statusCode, 400);
    assert.equal(f[write].mock.callCount(), 0);
  });
}
