import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCrewAssignmentController,
  reassignCrewController,
  acceptCrewAssignmentController,
  rejectCrewAssignmentController,
  getCrewAssignmentHistoryController,
} from '../src/modules/outages/controllers/crew-assignment.controller.js';

const user = { user_id: '7' };
const outageId = 'outage-ref';
const crewId = 5;
const scope = Symbol('authorized pair');
const token = Symbol('revision');
const request = { user, params: { outageId }, body: { crew_id: crewId } };
const snapshot = {
  outageExists: true, crewExists: true, status: 'Awaiting Crew', duplicate: false, token,
};

function fixture(t, { grant = { allowed: true, scope }, read = async () => snapshot,
  commit = async () => 'committed' } = {}) {
  const authorizeAssignment = t.mock.fn(async () => grant);
  const readAssignment = t.mock.fn(read);
  const commitAssignment = t.mock.fn(commit);
  const handler = createCrewAssignmentController({
    initialStatus: 'Pending',
    isValidId: id => id === outageId,
    isValidCrewId: id => id === crewId,
    authorizeAssignment, readAssignment, commitAssignment,
  });
  const res = makeResponse();
  const run = (req = request, next = assert.fail) => handler(req, res, next);
  return { run, res, authorizeAssignment, readAssignment, commitAssignment };
}

function makeResponse() {
  return {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; },
  };
}

const assignmentId = 'assignment-ref';

const historyRequest = { user, params: { outageId } };
const historyGrant = { allowed: true, scope, project: entries => entries };

function historyFixture(t, read, grant = historyGrant) {
  const authorizeAssignmentHistory = t.mock.fn(async () => grant);
  const readAssignmentHistory = t.mock.fn(read);
  const handler = getCrewAssignmentHistoryController({
    isValidId: id => id === outageId,
    authorizeAssignmentHistory,
    readAssignmentHistory,
  });
  const res = makeResponse();
  const run = (req = historyRequest, next = assert.fail) => handler(req, res, next);
  return { run, res, authorizeAssignmentHistory, readAssignmentHistory };
}

test('assignment history includes visible previous assignments, rejection, replacement and acceptance', async (t) => {
  const entries = [
    { assignmentId, to_status: 'Pending' },
    { assignmentId, from_status: 'Pending', to_status: 'Rejected' },
    { assignmentId: 'new', previousId: assignmentId, to_status: 'Pending' },
    { assignmentId: 'new', from_status: 'Pending', to_status: 'Accepted' },
  ];
  const f = historyFixture(t, async () => [...entries, { assignmentId: 'hidden' }], {
    ...historyGrant, project: rows => rows.filter(row => row.assignmentId !== 'hidden'),
  });
  await f.run();
  assert.deepEqual(f.authorizeAssignmentHistory.mock.calls[0].arguments, [user, outageId]);
  assert.deepEqual(f.readAssignmentHistory.mock.calls[0].arguments, [outageId, scope]);
  assert.equal(f.res.statusCode, 200);
  assert.deepEqual(f.res.body, { success: true, message: 'Assignment history retrieved.', data: entries });
});

test('assignment history strips actors, reasons and restricted fields even after broad projection', async (t) => {
  const visible = { assignmentId, to_status: 'Rejected', acted_at: '2026-12-17T10:00:00Z' };
  const f = historyFixture(t, async () => [{
    ...visible, acted_by: 7, assigned_by: 8, rejection_reason: 'private', reason: 'private',
    actor: { name: 'private' }, previousId: { secret: true }, token: 'internal',
  }]);
  await f.run();
  assert.deepEqual(f.res.body.data, [visible]);
});

test('assignment history returns an empty list for an accessible outage without history', async (t) => {
  const f = historyFixture(t, async () => []);
  await f.run();
  assert.equal(f.res.statusCode, 200);
  assert.deepEqual(f.res.body.data, []);
});

test('assignment history returns 404 for a missing outage', async (t) => {
  const f = historyFixture(t, async () => null);
  await f.run();
  assert.equal(f.res.statusCode, 404);
  assert.equal(f.res.body.data, null);
});

for (const [label, input, status] of [
  ['missing authentication', { user: undefined }, 401],
  ['missing outage ID', { params: {} }, 400],
  ['invalid outage ID', { params: { outageId: 'bad' } }, 400],
  ['query overrides', { query: { includeActors: true } }, 400],
  ['request body', { body: { status: 'Accepted' } }, 400],
]) {
  test('assignment history blocks ' + label + ' before access', async (t) => {
    const f = historyFixture(t, assert.fail);
    await f.run({ ...historyRequest, ...input });
    assert.equal(f.res.statusCode, status);
    assert.equal(f.authorizeAssignmentHistory.mock.callCount(), 0);
    assert.equal(f.readAssignmentHistory.mock.callCount(), 0);
  });
}

test('assignment history requires permission, scope and projection before reading', async (t) => {
  for (const grant of [{ ...historyGrant, allowed: false }, { allowed: true, scope },
    { ...historyGrant, scope: null }]) {
    const f = historyFixture(t, assert.fail, grant);
    await f.run();
    assert.equal(f.res.statusCode, 403);
    assert.equal(f.res.body.data, null);
    assert.equal(f.readAssignmentHistory.mock.callCount(), 0);
  }
});

test('assignment history forwards persistence failures without exposing a response', async (t) => {
  const failure = new Error('Read failed');
  const f = historyFixture(t, async () => { throw failure; });
  const next = t.mock.fn();
  await f.run(historyRequest, next);
  assert.equal(next.mock.callCount(), 1);
  assert.equal(next.mock.calls[0].arguments[0], failure);
  assert.equal(f.res.statusCode, undefined);
});

const replacementRequest = { ...request, params: { outageId, assignmentId } };
const previous = Object.freeze({
  outageId, assignmentId, crewId: 3, status: 'Rejected', replaced: false,
  rejection_reason: 'Unsafe site',
});
const replacementSnapshot = { ...snapshot, previous };

function reassignmentFixture(t, {
  grant = { allowed: true, scope },
  read = async () => replacementSnapshot,
  commit = async () => 'committed',
} = {}) {
  const authorizeReassignment = t.mock.fn(async () => grant);
  const readReassignment = t.mock.fn(read);
  const commitReassignment = t.mock.fn(commit);
  const handler = reassignCrewController({
    initialStatus: 'Pending',
    isValidId: id => id === outageId,
    isValidAssignmentId: id => id === assignmentId,
    isValidCrewId: id => id === crewId,
    authorizeReassignment, readReassignment, commitReassignment,
  });
  const res = makeResponse();
  const run = (req = replacementRequest, next = assert.fail) => handler(req, res, next);
  return { run, res, authorizeReassignment, readReassignment, commitReassignment };
}

test('reassignment creates a fresh Pending assignment and leaves the rejected record untouched', async (t) => {
  const f = reassignmentFixture(t);
  await f.run();
  assert.deepEqual(f.authorizeReassignment.mock.calls[0].arguments, [user, outageId, assignmentId, crewId]);
  assert.deepEqual(f.readReassignment.mock.calls[0].arguments, [outageId, assignmentId, crewId, scope]);
  assert.equal(f.commitReassignment.mock.callCount(), 1);
  const args = f.commitReassignment.mock.calls[0].arguments;
  const history = args[4];
  assert.ok(Number.isFinite(Date.parse(history.acted_at)));
  assert.deepEqual(args, [outageId, assignmentId, token, {
    crew_id: crewId, status: 'Pending', assigned_by: user.user_id, rejection_reason: null,
  }, {
    from_status: 'Awaiting Crew', to_status: 'Crew Assigned',
    acted_by: user.user_id, acted_at: history.acted_at, reason: null,
  }, scope]);
  assert.equal(previous.status, 'Rejected');
  assert.equal(previous.rejection_reason, 'Unsafe site');
  assert.equal(f.res.statusCode, 201);
  assert.deepEqual(f.res.body.data, { crew_id: crewId, status: 'Pending' });
});

for (const [label, input, status] of [
  ['missing authentication', { user: undefined }, 401],
  ['invalid outage', { params: { outageId: 'bad', assignmentId } }, 400],
  ['missing previous ID', { params: { outageId } }, 400],
  ['invalid previous ID', { params: { outageId, assignmentId: 'bad' } }, 400],
  ['invalid replacement ID', { body: { crew_id: 'bad' } }, 400],
  ['spoofed assigner', { body: { crew_id: crewId, assigned_by: 999 } }, 400],
  ['client status', { body: { crew_id: crewId, status: 'Accepted' } }, 400],
]) {
  test('reassignment blocks ' + label + ' before record access', async (t) => {
    const f = reassignmentFixture(t);
    await f.run({ ...replacementRequest, ...input });
    assert.equal(f.res.statusCode, status);
    assert.equal(f.readReassignment.mock.callCount(), 0);
    assert.equal(f.commitReassignment.mock.callCount(), 0);
  });
}

test('reassignment requires scoped permission for the previous assignment and replacement crew', async (t) => {
  for (const grant of [{ allowed: false, scope }, { allowed: true }]) {
    const f = reassignmentFixture(t, { grant });
    await f.run();
    assert.equal(f.res.statusCode, 403);
    assert.equal(f.readReassignment.mock.callCount(), 0);
    assert.equal(f.commitReassignment.mock.callCount(), 0);
  }
});

for (const [label, fields, status] of [
  ['missing outage', { outageExists: false }, 404],
  ['missing replacement crew', { crewExists: false }, 404],
  ['missing previous assignment', { previous: null }, 404],
  ['different outage', { previous: { ...previous, outageId: 'other' } }, 404],
  ['different assignment', { previous: { ...previous, assignmentId: 'other' } }, 404],
  ['non-rejected assignment', { previous: { ...previous, status: 'Pending' } }, 400],
  ['same crew', { previous: { ...previous, crewId: String(crewId) } }, 400],
  ['already replaced', { previous: { ...previous, replaced: true } }, 409],
  ['active duplicate', { duplicate: true }, 409],
  ['outage still assigned', { status: 'Crew Assigned' }, 400],
]) {
  test('reassignment skips writes for ' + label, async (t) => {
    const f = reassignmentFixture(t, { read: async () => ({ ...replacementSnapshot, ...fields }) });
    await f.run();
    assert.equal(f.res.statusCode, status);
    assert.equal(f.res.body.data, null);
    assert.equal(f.commitReassignment.mock.callCount(), 0);
  });
}

test('concurrent reassignment returns 409 without a second insert', async (t) => {
  for (const outcome of ['duplicate', 'conflict']) {
    const f = reassignmentFixture(t, { commit: async () => outcome });
    await f.run();
    assert.equal(f.res.statusCode, 409);
    assert.equal(f.commitReassignment.mock.callCount(), 1);
  }
});

test('reassignment forwards storage errors and requires an explicit commit', async (t) => {
  const fail = async () => { throw new Error('Storage failed'); };
  for (const options of [
    { read: fail }, { read: async () => ({ ...replacementSnapshot, token: null }) },
    { commit: fail }, { commit: async () => undefined },
  ]) {
    const f = reassignmentFixture(t, options);
    const next = t.mock.fn();
    await f.run(replacementRequest, next);
    if (options.read) assert.equal(f.commitReassignment.mock.callCount(), 0);
    assert.equal(next.mock.callCount(), 1);
    assert.ok(next.mock.calls[0].arguments[0] instanceof Error);
    assert.equal(f.res.statusCode, undefined);
  }
});

const acceptRequest = { user, params: { outageId, assignmentId } };
const pending = { outageId, assignmentId, status: 'Pending', token };

const rejectRequest = { user, params: { outageId, assignmentId }, body: { rejection_reason: ' Unsafe site ' } };
const rejectionSnapshot = { ...pending, outageStatus: 'Crew Assigned', returnToAwaitingCrew: true };

function rejectionFixture(t, {
  grant = { allowed: true, scope },
  read = async () => rejectionSnapshot,
  commit = async () => 'committed',
} = {}) {
  const authorizeRejection = t.mock.fn(async () => grant);
  const readRejection = t.mock.fn(read);
  const commitRejection = t.mock.fn(commit);
  const handler = rejectCrewAssignmentController({
    isValidId: id => id === outageId,
    isValidAssignmentId: id => id === assignmentId,
    authorizeRejection, readRejection, commitRejection,
  });
  const res = makeResponse();
  const run = (req = rejectRequest, next = assert.fail) => handler(req, res, next);
  return { run, res, authorizeRejection, readRejection, commitRejection };
}

test('rejection commits both histories and returns the outage to Awaiting Crew without cancellation', async (t) => {
  const f = rejectionFixture(t);
  await f.run();
  assert.deepEqual(f.authorizeRejection.mock.calls[0].arguments, [user, outageId, assignmentId]);
  assert.deepEqual(f.readRejection.mock.calls[0].arguments, [outageId, assignmentId, scope]);
  assert.equal(f.commitRejection.mock.callCount(), 1);
  const args = f.commitRejection.mock.calls[0].arguments;
  const [, , , assignment, outage] = args;
  assert.ok(Number.isFinite(Date.parse(assignment.acted_at)));
  assert.ok(Number.isFinite(Date.parse(outage.acted_at)));
  assert.deepEqual(args, [outageId, assignmentId, token, {
    from_status: 'Pending', to_status: 'Rejected', rejection_reason: 'Unsafe site',
    acted_by: user.user_id, acted_at: assignment.acted_at,
  }, {
    from_status: 'Crew Assigned', to_status: 'Awaiting Crew',
    acted_by: user.user_id, acted_at: outage.acted_at, reason: null,
  }, scope]);
  assert.equal(f.res.statusCode, 200);
  assert.deepEqual(f.res.body, {
    success: true, message: 'Assignment rejected.', data: { status: 'Rejected' },
  });
});

test('rejection leaves the outage untouched when policy says coverage remains', async (t) => {
  const f = rejectionFixture(t, {
    read: async () => ({ ...rejectionSnapshot, returnToAwaitingCrew: false }),
  });
  await f.run();
  assert.equal(f.res.statusCode, 200);
  assert.equal(f.commitRejection.mock.calls[0].arguments[4], null);
});

for (const [label, input, status] of [
  ['missing authentication', { user: undefined }, 401],
  ['invalid outage ID', { params: { outageId: 'bad', assignmentId } }, 400],
  ['invalid assignment ID', { params: { outageId, assignmentId: 'bad' } }, 400],
  ['actor spoofing', { body: { ...rejectRequest.body, acted_by: 999 } }, 400],
  ['assignment status spoofing', { body: { ...rejectRequest.body, status: 'Pending' } }, 400],
  ['cancellation override', { body: { ...rejectRequest.body, to_status: 'Cancelled' } }, 400],
  ['policy override', { query: { returnToAwaitingCrew: true } }, 400],
]) {
  test('rejection blocks ' + label + ' before record access', async (t) => {
    const f = rejectionFixture(t);
    await f.run({ ...rejectRequest, ...input });
    assert.equal(f.res.statusCode, status);
    assert.equal(f.authorizeRejection.mock.callCount(), 0);
    assert.equal(f.readRejection.mock.callCount(), 0);
    assert.equal(f.commitRejection.mock.callCount(), 0);
  });
}

test('rejection requires a nonblank string reason', async (t) => {
  for (const body of [{}, { rejection_reason: '   ' }, { rejection_reason: 42 }]) {
    const f = rejectionFixture(t);
    await f.run({ ...rejectRequest, body });
    assert.equal(f.res.statusCode, 400);
    assert.match(f.res.body.message, /rejection_reason/);
    assert.equal(f.commitRejection.mock.callCount(), 0);
  }
});

test('rejection requires permission and scope before reading', async (t) => {
  for (const grant of [{ allowed: false, scope }, { allowed: true }]) {
    const f = rejectionFixture(t, { grant });
    await f.run();
    assert.equal(f.res.statusCode, 403);
    assert.equal(f.readRejection.mock.callCount(), 0);
    assert.equal(f.commitRejection.mock.callCount(), 0);
  }
});

for (const [label, result, status] of [
  ['missing outage or assignment', null, 404],
  ['another outage', { ...rejectionSnapshot, outageId: 'other' }, 404],
  ['another assignment', { ...rejectionSnapshot, assignmentId: 'other' }, 404],
  ['accepted assignment', { ...rejectionSnapshot, status: 'Accepted' }, 400],
  ['withdrawn assignment', { ...rejectionSnapshot, status: 'Withdrawn' }, 400],
  ['completed assignment', { ...rejectionSnapshot, status: 'Completed' }, 400],
  ['duplicate rejection', { ...rejectionSnapshot, status: 'Rejected' }, 409],
  ['wrong outage state', { ...rejectionSnapshot, outageStatus: 'Classified' }, 400],
]) {
  test('rejection prevents writes for ' + label, async (t) => {
    const f = rejectionFixture(t, { read: async () => result });
    await f.run();
    assert.equal(f.res.statusCode, status);
    assert.equal(f.res.body.data, null);
    assert.equal(f.commitRejection.mock.callCount(), 0);
  });
}

test('rejection returns 409 for concurrent changes without retrying', async (t) => {
  for (const outcome of ['duplicate', 'conflict']) {
    const f = rejectionFixture(t, { commit: async () => outcome });
    await f.run();
    assert.equal(f.res.statusCode, 409);
    assert.equal(f.commitRejection.mock.callCount(), 1);
  }
});

test('rejection stops on missing policy, missing revision or persistence failure', async (t) => {
  const error = new Error('Transaction failed');
  const fail = async () => { throw error; };
  for (const options of [
    { read: async () => pending },
    { read: async () => ({ ...rejectionSnapshot, token: null }) },
    { read: fail }, { commit: fail }, { commit: async () => undefined },
  ]) {
    const f = rejectionFixture(t, options);
    const next = t.mock.fn();
    await f.run(rejectRequest, next);
    if (options.read) assert.equal(f.commitRejection.mock.callCount(), 0);
    assert.equal(next.mock.callCount(), 1);
    if (options.read === fail || options.commit === fail) {
      assert.equal(next.mock.calls[0].arguments[0], error);
    }
    assert.equal(f.res.statusCode, undefined);
  }
});

function acceptanceFixture(t, {
  grant = { allowed: true, scope },
  read = async () => pending,
  commit = async () => 'committed',
} = {}) {
  const authorizeAcceptance = t.mock.fn(async () => grant);
  const readAcceptance = t.mock.fn(read);
  const commitAcceptance = t.mock.fn(commit);
  const handler = acceptCrewAssignmentController({
    isValidId: id => id === outageId,
    isValidAssignmentId: id => id === assignmentId,
    authorizeAcceptance, readAcceptance, commitAcceptance,
  });
  const res = makeResponse();
  const run = (req = acceptRequest, next = assert.fail) => handler(req, res, next);
  return { run, res, authorizeAcceptance, readAcceptance, commitAcceptance };
}

test('acceptance records the authenticated actor and assignment history without an outage change', async (t) => {
  const f = acceptanceFixture(t);
  await f.run();
  assert.deepEqual(f.authorizeAcceptance.mock.calls[0].arguments, [user, outageId, assignmentId]);
  assert.deepEqual(f.readAcceptance.mock.calls[0].arguments, [outageId, assignmentId, scope]);
  assert.equal(f.commitAcceptance.mock.callCount(), 1);
  const args = f.commitAcceptance.mock.calls[0].arguments;
  const history = args[3];
  assert.ok(Number.isFinite(Date.parse(history.acted_at)));
  assert.deepEqual(args, [outageId, assignmentId, token, {
    from_status: 'Pending', to_status: 'Accepted', acted_by: user.user_id, acted_at: history.acted_at,
  }, scope]);
  assert.equal(f.res.statusCode, 200);
  assert.deepEqual(f.res.body, {
    success: true, message: 'Assignment accepted.', data: { status: 'Accepted' },
  });
});

for (const [label, input, status] of [
  ['missing identity', { user: undefined }, 401],
  ['invalid outage ID', { params: { outageId: 'bad', assignmentId } }, 400],
  ['invalid assignment ID', { params: { outageId, assignmentId: 'bad' } }, 400],
  ['actor spoofing', { body: { acted_by: 999 } }, 400],
  ['status spoofing', { body: { status: 'Pending' } }, 400],
  ['starting field response', { query: { to_status: 'Response In Progress' } }, 400],
]) {
  test('acceptance rejects ' + label + ' before record access', async (t) => {
    const f = acceptanceFixture(t);
    await f.run({ ...acceptRequest, ...input });
    assert.equal(f.res.statusCode, status);
    assert.equal(f.authorizeAcceptance.mock.callCount(), 0);
    assert.equal(f.readAcceptance.mock.callCount(), 0);
    assert.equal(f.commitAcceptance.mock.callCount(), 0);
  });
}

test('acceptance requires explicit permission and a record scope', async (t) => {
  for (const grant of [{ allowed: false, scope }, { allowed: true }]) {
    const f = acceptanceFixture(t, { grant });
    await f.run();
    assert.equal(f.res.statusCode, 403);
    assert.equal(f.readAcceptance.mock.callCount(), 0);
    assert.equal(f.commitAcceptance.mock.callCount(), 0);
  }
});

for (const [label, result, status] of [
  ['missing outage or assignment', null, 404],
  ['another outage', { ...pending, outageId: 'other' }, 404],
  ['another assignment', { ...pending, assignmentId: 'other' }, 404],
  ['Rejected', { ...pending, status: 'Rejected' }, 400],
  ['Withdrawn', { ...pending, status: 'Withdrawn' }, 400],
  ['Completed', { ...pending, status: 'Completed' }, 400],
  ['duplicate acceptance', { ...pending, status: 'Accepted' }, 409],
]) {
  test('acceptance skips writes for ' + label, async (t) => {
    const f = acceptanceFixture(t, { read: async () => result });
    await f.run();
    assert.equal(f.res.statusCode, status);
    assert.equal(f.res.body.data, null);
    assert.equal(f.commitAcceptance.mock.callCount(), 0);
  });
}

for (const outcome of ['conflict', 'duplicate']) {
  test('concurrent acceptance ' + outcome + ' returns 409 without retry', async (t) => {
    const f = acceptanceFixture(t, { commit: async () => outcome });
    await f.run();
    assert.equal(f.res.statusCode, 409);
    assert.equal(f.commitAcceptance.mock.callCount(), 1);
  });
}

test('acceptance forwards read and atomic write failures without reporting success', async (t) => {
  const failure = new Error('Persistence failed');
  const fail = async () => { throw failure; };
  for (const options of [
    { read: fail }, { read: async () => ({ ...pending, token: null }) },
    { commit: fail }, { commit: async () => undefined },
  ]) {
    const f = acceptanceFixture(t, options);
    const next = t.mock.fn();
    await f.run(acceptRequest, next);
    if (options.read) assert.equal(f.commitAcceptance.mock.callCount(), 0);
    assert.equal(next.mock.callCount(), 1);
    if (options.read === fail || options.commit === fail) {
      assert.equal(next.mock.calls[0].arguments[0], failure);
    }
    assert.equal(f.res.statusCode, undefined);
  }
});

test('initial assignment requires explicit Pending workflow configuration', () => {
  for (const initialStatus of [undefined, 'Accepted']) {
    assert.throws(() => createCrewAssignmentController({ initialStatus }), /Pending/);
  }
});

test('creates a Pending assignment and records the authorized outage transition together', async (t) => {
  const f = fixture(t);
  await f.run();
  assert.deepEqual(f.authorizeAssignment.mock.calls[0].arguments, [user, outageId, crewId]);
  assert.deepEqual(f.readAssignment.mock.calls[0].arguments, [outageId, crewId, scope]);
  assert.equal(f.commitAssignment.mock.callCount(), 1);
  const [id, revision, assignment, history, writeScope] = f.commitAssignment.mock.calls[0].arguments;
  assert.equal(id, outageId);
  assert.equal(revision, token);
  assert.equal(writeScope, scope);
  const data = { crew_id: crewId, status: 'Pending' };
  assert.deepEqual(assignment, { ...data, assigned_by: user.user_id, rejection_reason: null });
  assert.ok(Number.isFinite(Date.parse(history.acted_at)));
  assert.deepEqual(history, {
    from_status: 'Awaiting Crew', to_status: 'Crew Assigned',
    acted_by: user.user_id, acted_at: history.acted_at, reason: null,
  });
  assert.equal(f.res.statusCode, 201);
  assert.deepEqual(f.res.body, { success: true, message: 'Crew assigned.', data });
});

for (const [label, input, status] of [
  ['missing authentication', { user: undefined }, 401],
  ['invalid outage ID', { params: { outageId: 'bad' } }, 400],
  ['invalid crew ID', { body: { crew_id: 'bad' } }, 400],
  ['replacement path', { params: { outageId, assignmentId } }, 400],
  ['missing crew ID', { body: {} }, 400],
  ['assigner spoofing', { body: { ...request.body, assigned_by: 999 } }, 400],
  ['client assignment status', { body: { ...request.body, status: 'Accepted' } }, 400],
  ['unrelated fields', { body: { ...request.body, priority: 'critical' } }, 400],
  ['query overrides', { query: { status: 'Pending' } }, 400],
]) {
  test('initial assignment rejects ' + label + ' before access', async (t) => {
    const f = fixture(t);
    await f.run({ ...request, ...input });
    assert.equal(f.res.statusCode, status);
    assert.equal(f.res.body.data, null);
    assert.equal(f.authorizeAssignment.mock.callCount(), 0);
    assert.equal(f.readAssignment.mock.callCount(), 0);
    assert.equal(f.commitAssignment.mock.callCount(), 0);
  });
}

test('assignment requires authorization and a scope before reading records', async (t) => {
  for (const grant of [{ allowed: false, scope }, { allowed: true }]) {
    const f = fixture(t, { grant });
    await f.run();
    assert.equal(f.res.statusCode, 403);
    assert.equal(f.readAssignment.mock.callCount(), 0);
    assert.equal(f.commitAssignment.mock.callCount(), 0);
  }
});

for (const [label, fields, status] of [
  ['missing outage', { outageExists: false }, 404],
  ['missing crew', { crewExists: false }, 404],
  ['invalid persisted status', { status: 'Classified' }, 400],
  ['duplicate active assignment', { duplicate: true }, 409],
  ['known previous rejection', { previous }, 409],
]) {
  test('initial assignment prevents writes for ' + label, async (t) => {
    const f = fixture(t, { read: async () => ({ ...snapshot, ...fields }) });
    await f.run();
    assert.equal(f.res.statusCode, status);
    assert.equal(f.res.body.data, null);
    assert.equal(f.commitAssignment.mock.callCount(), 0);
  });
}

for (const outcome of ['duplicate', 'conflict']) {
  test('concurrent assignment ' + outcome + ' returns 409 without retry', async (t) => {
    const f = fixture(t, { commit: async () => outcome });
    await f.run();
    assert.equal(f.res.statusCode, 409);
    assert.equal(f.res.body.success, false);
    assert.equal(f.commitAssignment.mock.callCount(), 1);
  });
}

test('assignment forwards failures and never acknowledges an unconfirmed transaction', async (t) => {
  const failure = new Error('Persistence failed');
  const fail = async () => { throw failure; };
  for (const options of [
    { read: fail }, { read: async () => ({ ...snapshot, token: null }) },
    { read: async () => ({ ...snapshot, duplicate: undefined }) },
    { commit: fail }, { commit: async () => undefined },
  ]) {
    const f = fixture(t, options);
    const next = t.mock.fn();
    await f.run(request, next);
    if (options.read) assert.equal(f.commitAssignment.mock.callCount(), 0);
    assert.equal(next.mock.callCount(), 1);
    const error = next.mock.calls[0].arguments[0];
    assert.ok(error instanceof Error);
    if (options.read === fail || options.commit === fail) assert.equal(error, failure);
    assert.equal(f.res.statusCode, undefined);
  }
});
