import test from 'node:test';
import assert from 'node:assert/strict';
import { rejectCrewAssignmentController } from '../src/modules/outages/controllers/crew-assignment.controller.js';
import {
  createOutageController,
  classifyOutageController,
  associateAffectedResourceController,
  getOutageController,
  getOutageStatusHistoryController,
  listOutagesController,
  updateOutagePrioritySeverityController,
  updateOutageStatusController,
} from '../src/modules/outages/controllers/outage.controller.js';

const user = { user_id: '7' };
const body = {
  outage_type: 'unplanned',
  description: ' Power interruption ',
  priority: 'high',
  severity: 'major',
  reported_by: 999,
};

const makeResponse = () => ({
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(payload) {
    this.body = payload;
  },
});

test('creates an outage using the authenticated reporter and prepared fields', async (t) => {
  const saved = {
    outage_id: '21', outage_reference: '33463f11-8ee0-41d2-95ca-8dc17c7e81b2',
    outage_type: 'unplanned', priority: 'high', severity: 'major', current_status: 'New',
  };
  const persist = t.mock.fn(async () => ({
    ...saved, reported_by: user.user_id, customer_phone: 'private', created_at: 'internal',
  }));
  const res = makeResponse();
  await createOutageController(persist)({ user, body }, res, assert.fail);

  assert.equal(persist.mock.callCount(), 1);
  const [fields] = persist.mock.calls[0].arguments;
  assert.equal(fields.reported_by, user.user_id);
  assert.equal(fields.description, 'Power interruption');
  assert.equal(fields.customer_email, null);
  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.body, {
    success: true,
    message: 'Outage created successfully.',
    data: saved,
  });
});

test('uses the verified BIGINT string even when request data claims another actor', async (t) => {
  const user_id = '9223372036854775807';
  const persist = t.mock.fn(async () => ({ outage_id: '21' }));
  const res = makeResponse();
  const req = {
    user: { user_id, id: '10' },
    body: { ...body, user_id: '11' },
    query: { user_id: '12' },
    params: { user_id: '13' },
  };
  await createOutageController(persist)(req, res, assert.fail);
  assert.equal(res.statusCode, 201);
  assert.equal(persist.mock.calls[0].arguments[0].reported_by, user_id);
});

test('rejects an id-only profile even when request data supplies user_id', async (t) => {
  const persist = t.mock.fn();
  const res = makeResponse();
  const req = {
    user: { id: '7' },
    body: { ...body, user_id: '7' },
    query: { user_id: '7' },
    params: { user_id: '7' },
  };
  await createOutageController(persist)(req, res, assert.fail);
  assert.equal(res.statusCode, 401);
  assert.equal(persist.mock.callCount(), 0);
});

test('rejects invalid authenticated IDs before authorizing a read', async (t) => {
  const authorizeList = t.mock.fn();
  const list = listOutagesController({ authorizeList });
  for (const user_id of [7, 7n, ['7'], {}, '', ' 7', '0', '07', '-7', '7.1', '7x', '9223372036854775808']) {
    const res = makeResponse();
    await list({ user: { user_id } }, res, assert.fail);
    assert.equal(res.statusCode, 401);
  }
  assert.equal(authorizeList.mock.callCount(), 0);
});

test('rejects a body-supplied reporter without an authenticated ID', async (t) => {
  const persist = t.mock.fn();
  const handler = createOutageController(persist);
  for (const user of [undefined, {}, { user_id: null }, { user_id: ' ' }]) {
    const res = makeResponse();
    await handler({ user, body }, res, assert.fail);
    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.body, {
      success: false,
      message: 'Authentication required.',
      data: null,
    });
  }
  assert.equal(persist.mock.callCount(), 0);
});

test('returns validation errors without saving invalid input', async (t) => {
  const persist = t.mock.fn();
  const res = makeResponse();
  const req = { user, body: { ...body, description: ' ' } };
  await createOutageController(persist)(req, res, assert.fail);

  assert.equal(persist.mock.callCount(), 0);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, {
    success: false,
    message: 'description is required.',
    data: null,
  });
});

test('forwards persistence failures to error middleware without responding', async (t) => {
  const failure = new Error('Write failed');
  const persist = async () => { throw failure; };
  const next = t.mock.fn();
  const res = makeResponse();
  await createOutageController(persist)({ user, body }, res, next);

  assert.equal(next.mock.callCount(), 1);
  assert.equal(next.mock.calls[0].arguments[0], failure);
  assert.equal(res.statusCode, undefined);
  assert.equal(res.body, undefined);
});

const params = { outageId: 'opaque-ref' };
const scope = Symbol('authorized scope');
const visible = { description: 'Power interruption' };
const record = { ...visible, customer_phone: 'restricted' };
const grant = (project) => ({ allowed: true, scope, project });
const isValidId = (id) => id === params.outageId;

const listRow = {
  outage_id: '9223372036854775807', outage_reference: '33463f11-8ee0-41d2-95ca-8dc17c7e81b2',
  outage_type: 'unplanned', priority: 'high', severity: 'major',
  current_status: 'Under Review', created_at: '2026-12-01T12:00:00.000Z',
};

test('lists only projected records using the authenticated scope', async () => {
  const handler = listOutagesController({
    authorizeList: async caller => {
      assert.equal(caller, user);
      return grant(rows => rows.map(row => ({ ...row, priority: 'high' })));
    },
    readList: async (filter, options) => {
      assert.equal(filter, scope);
      assert.deepEqual(options, { page: 1, limit: 20, offset: 0, search: '' });
      const row = {
        ...listRow, priority: 'low', created_at: new Date(listRow.created_at),
        customer_name: 'private', customer_phone: 'private', customer_email: 'private',
        description: 'private', reported_by: '7', archived_at: null,
      };
      return { records: [row], total: 1 };
    },
  });
  const res = makeResponse();
  await handler({ user, query: {} }, res, assert.fail);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    success: true, message: 'Outages retrieved.', data: [listRow],
    meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
  });
});

test('list forwards combined filters, trimmed reference and maximum limit', async () => {
  const filters = {
    priority: 'high', outage_type: 'unplanned', severity: 'major', current_status: 'Under Review',
  };
  const handler = listOutagesController({
    authorizeList: () => grant(rows => rows),
    readList: async (access, options) => {
      assert.equal(access, scope);
      assert.deepEqual(options, { page: 2, limit: 100, offset: 100, search: '33463F', ...filters });
      return { records: [listRow], total: 101 };
    },
  });
  const res = makeResponse();
  await handler({ user, query: { page: '2', limit: '100', search: ' 33463F ', ...filters } }, res, assert.fail);
  assert.deepEqual(res.body.meta, { page: 2, limit: 100, total: 101, totalPages: 2 });
  assert.deepEqual(res.body.data, [listRow]);
});

test('list supports individual filters including terminal statuses and empty results', async () => {
  for (const query of [
    { search: 'AbC' }, { priority: 'critical' }, { severity: 'minor' },
    { outage_type: 'planned' }, { current_status: 'New' },
    { current_status: 'Closed' }, { current_status: 'Cancelled' },
  ]) {
    const handler = listOutagesController({
      authorizeList: () => grant(rows => rows),
      readList: async (access, options) => {
        assert.deepEqual(options, { page: 1, limit: 20, offset: 0, search: '', ...query });
        return { records: [], total: 0 };
      },
    });
    const res = makeResponse();
    await handler({ user, query }, res, assert.fail);
    assert.deepEqual(res.body.data, []);
    assert.deepEqual(res.body.meta, { page: 1, limit: 20, total: 0, totalPages: 0 });
  }
});

test('list rejects invalid pagination and unsafe offsets before authorization', async () => {
  const handler = listOutagesController({ authorizeList: assert.fail });
  const queries = [{ limit: '101' }, { page: '9007199254740991', limit: '2' }];
  for (const value of ['0', '-1', '1.5', '1e2', ' 1', '2x', '', '9007199254740992', 1, null]) {
    queries.push({ page: value }, { limit: value });
  }
  for (const query of queries) {
    const res = makeResponse();
    await handler({ user, query }, res, assert.fail);
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.body, { success: false, message: 'Invalid outage list query.', data: null });
  }
});

test('list rejects duplicate, nested, unsupported, spoofed and invalid filters', async () => {
  const handler = listOutagesController({ authorizeList: assert.fail });
  for (const query of [
    { page: ['1', '2'] }, { search: ['x'] }, { priority: { value: 'high' } },
    { 'priority[]': 'high' }, { constructor: 'x' }, { user_id: '42' }, { sort: 'priority' },
    { service_area: '1' }, { priority: 'urgent' }, { current_status: 'constructor' },
    { current_status: 'closed' }, { severity: 'high' }, { outage_type: 'other' },
  ]) {
    const res = makeResponse();
    await handler({ user, query }, res, assert.fail);
    assert.equal(res.statusCode, 400);
  }
});

test('list forwards malformed results and projections without sending misleading metadata', async t => {
  const page = { records: [listRow], total: 1 };
  for (const [result, project = rows => rows] of [
    [null], [{}], [{ records: {}, total: 0 }], [{ ...page, total: '1' }],
    [{ ...page, total: -1 }], [{ ...page, total: 1.5 }], [{ ...page, total: 0 }],
    [{ ...page, total: 2 }], [page, () => null], [page, () => []],
    [page, () => [{ ...listRow, outage_id: 7 }]], [page, () => [{}]],
    [page, () => [{ ...listRow, created_at: '2026-02-30T12:00:00Z' }]],
  ]) {
    const handler = listOutagesController({
      authorizeList: () => grant(project), readList: async () => result,
    });
    const res = makeResponse();
    const next = t.mock.fn();
    await handler({ user }, res, next);
    assert.equal(next.mock.callCount(), 1);
    assert.ok(next.mock.calls[0].arguments[0] instanceof Error);
    assert.equal(res.statusCode, undefined);
  }
});

test('returns only authorized detail fields for the validated reference', async () => {
  const handler = getOutageController({
    isValidId,
    authorizeDetail: async (caller, id) => {
      assert.equal(caller, user);
      assert.equal(id, params.outageId);
      return grant(({ description }) => ({ description }));
    },
    readDetail: async (id, filter) => {
      assert.equal(id, params.outageId);
      assert.equal(filter, scope);
      return record;
    },
  });
  const res = makeResponse();
  await handler({ user, params }, res, assert.fail);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    success: true, message: 'Outage retrieved.', data: visible,
  });
});

for (const [name, factory] of [
  ['list', listOutagesController],
  ['detail', getOutageController],
  ['history', getOutageStatusHistoryController],
]) {
  const build = (authorize, read) => factory({
    isValidId, authorizeList: authorize, authorizeDetail: authorize,
    readList: read, readDetail: read, authorizeHistory: authorize, readHistory: read,
  });

  test(name + ' rejects missing authentication and unsupported inputs before access', async () => {
    const handler = build(assert.fail, assert.fail);
    for (const [req, status] of [
      [{ params }, 401],
      [{ user: { user_id: ' ' }, params }, 401],
      [{ user, params, query: { page: name === 'list' ? '0' : '1' } }, 400],
      [{ user, params, query: { priority: name === 'list' ? 'invalid' : 'high' } }, 400],
      [{ user, params, body }, 400],
    ]) {
      const res = makeResponse();
      await handler(req, res, assert.fail);
      assert.equal(res.statusCode, status);
      assert.equal(res.body.data, null);
    }
  });

  test(name + ' denies refused or incomplete grants before persistence', async () => {
    for (const decision of [null, { allowed: false }, { allowed: true, scope }]) {
      const res = makeResponse();
      await build(async () => decision, assert.fail)({ user, params }, res, assert.fail);
      assert.equal(res.statusCode, 403);
      assert.deepEqual(res.body, { success: false, message: 'Access denied.', data: null });
    }
  });

  test(name + ' forwards persistence failures without sending a response', async (t) => {
    const failure = new Error('Read failed');
    const handler = build(() => grant(assert.fail), async () => { throw failure; });
    const res = makeResponse();
    const next = t.mock.fn();
    await handler({ user, params }, res, next);
    assert.equal(next.mock.callCount(), 1);
    assert.equal(next.mock.calls[0].arguments[0], failure);
    assert.equal(res.statusCode, undefined);
    assert.equal(res.body, undefined);
  });
}

test('detail rejects missing, blank and validator-rejected IDs before authorization', async () => {
  const handler = getOutageController({ isValidId, authorizeDetail: assert.fail });
  for (const outageId of [undefined, ' ', 'invalid-ref']) {
    const res = makeResponse();
    await handler({ user, params: { outageId } }, res, assert.fail);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.data, null);
  }
});

test('detail returns 404 for a missing record and 403 for a withheld projection', async () => {
  for (const [result, status] of [[null, 404], [record, 403]]) {
    const handler = getOutageController({
      isValidId,
      authorizeDetail: () => grant(() => null),
      readDetail: async () => result,
    });
    const res = makeResponse();
    await handler({ user, params }, res, assert.fail);
    assert.equal(res.statusCode, status);
    assert.equal(res.body.data, null);
  }
});

const transition = { from_status: 'Reported', to_status: 'Under Review' };

test('history scopes the read and returns only projected transitions', async () => {
  const handler = getOutageStatusHistoryController({
    isValidId,
    authorizeHistory: async (caller, id) => {
      assert.equal(caller, user);
      assert.equal(id, params.outageId);
      return grant(async ([first]) => [first]);
    },
    readHistory: async (id, filter) => {
      assert.equal(id, params.outageId);
      assert.equal(filter, scope);
      return [transition, { reason: 'withheld' }];
    },
  });
  const res = makeResponse();
  await handler({ user, params }, res, assert.fail);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    success: true, message: 'Status history retrieved.', data: [transition],
  });
});

test('history excludes actor and extra fields even from an overly broad projection', async () => {
  const handler = getOutageStatusHistoryController({
    isValidId,
    authorizeHistory: () => grant(rows => rows),
    readHistory: async () => [{
      ...transition, acted_by: 999, customer_phone: 'private', reason: { actor: 'private' },
    }],
  });
  const res = makeResponse();
  await handler({ user, params }, res, assert.fail);
  assert.deepEqual(res.body.data, [transition]);
});

test('history rejects an invalid identifier before authorization', async () => {
  const handler = getOutageStatusHistoryController({
    isValidId, authorizeHistory: assert.fail, readHistory: assert.fail,
  });
  const res = makeResponse();
  await handler({ user, params: { outageId: 'invalid-ref' } }, res, assert.fail);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.data, null);
});

for (const [scenario, rows, status] of [['empty history', [], 200], ['missing outage', null, 404]]) {
  test('history returns ' + status + ' for ' + scenario, async () => {
    const handler = getOutageStatusHistoryController({
      isValidId,
      authorizeHistory: () => grant(entries => entries),
      readHistory: async () => rows,
    });
    const res = makeResponse();
    await handler({ user, params }, res, assert.fail);
    assert.equal(res.statusCode, status);
    assert.deepEqual(res.body.data, rows);
  });
}

const token = Symbol('snapshot');
const target = { ...params, resource: 'zones', resourceId: '9007199254740993' };
const associationRequest = { user, params: target };
const available = { outageExists: true, resourceExists: true, linked: false, token };

function associationFixture(t, {
  resource = 'zones', grant = { allowed: true, scope }, snapshot = available,
  commitOperation = async () => 'committed',
} = {}) {
  const authorizeAssociation = t.mock.fn(async () => grant);
  const read = t.mock.fn(async () => snapshot);
  const commit = t.mock.fn(commitOperation);
  const adapter = { isValidId: id => id === target.resourceId, read, commit };
  const handler = associateAffectedResourceController({
    isValidId, authorizeAssociation, associations: new Map([[resource, adapter]]),
  });
  const res = makeResponse();
  const run = (request = associationRequest, next = assert.fail) => handler(request, res, next);
  return { authorizeAssociation, read, commit, res, run };
}

for (const resource of ['zones', 'assets']) {
  test('association uses the scoped ' + resource + ' adapter and authenticated actor', async (t) => {
    const f = associationFixture(t, { resource });
    const link = { ...target, resource };
    await f.run({ user, params: link });
    assert.deepEqual(f.authorizeAssociation.mock.calls[0].arguments, [user, link]);
    assert.deepEqual(f.read.mock.calls[0].arguments, [link, scope]);
    assert.equal(f.commit.mock.callCount(), 1);
    assert.deepEqual(f.commit.mock.calls[0].arguments, [link, token, user.user_id, scope]);
    assert.equal(f.res.statusCode, 200);
    assert.deepEqual(f.res.body, { success: true, message: 'Affected resource associated.', data: null });
  });
}

for (const [scenario, request, status] of [
  ['missing authentication', { user: undefined }, 401],
  ['actor spoofing', { body: { acted_by: 999 } }, 400],
  ['query overrides', { query: { resourceId: '1' } }, 400],
  ['unsupported resource', { params: { ...target, resource: 'feeders' } }, 400],
  ['unconfigured service area link', { params: { ...target, resource: 'service-areas' } }, 400],
  ['invalid outage ID', { params: { ...target, outageId: 'bad' } }, 400],
  ['invalid resource ID', { params: { ...target, resourceId: 'bad' } }, 400],
]) {
  test('association rejects ' + scenario + ' before accessing records', async (t) => {
    const f = associationFixture(t);
    await f.run({ ...associationRequest, ...request });
    assert.equal(f.res.statusCode, status);
    assert.equal(f.authorizeAssociation.mock.callCount(), 0);
    assert.equal(f.read.mock.callCount(), 0);
    assert.equal(f.commit.mock.callCount(), 0);
  });
}

for (const [scenario, options, status] of [
  ['denied access', { grant: { allowed: false, scope } }, 403],
  ['missing scope', { grant: { allowed: true } }, 403],
  ['missing outage', { snapshot: { outageExists: false } }, 404],
  ['missing resource', { snapshot: { outageExists: true, resourceExists: false } }, 404],
  ['existing link', { snapshot: { ...available, linked: true } }, 409],
]) {
  test('association skips write for ' + scenario, async (t) => {
    const f = associationFixture(t, options);
    await f.run();
    assert.equal(f.res.statusCode, status);
    assert.equal(f.res.body.data, null);
    if (status === 403) assert.equal(f.read.mock.callCount(), 0);
    assert.equal(f.commit.mock.callCount(), 0);
  });
}

for (const outcome of ['conflict', 'duplicate']) {
  test('concurrent association ' + outcome + ' returns 409 without retry', async (t) => {
    const f = associationFixture(t, { commitOperation: async () => outcome });
    await f.run();
    assert.equal(f.res.statusCode, 409);
    assert.equal(f.res.body.success, false);
    assert.equal(f.commit.mock.callCount(), 1);
  });
}

test('association forwards storage failures and never acknowledges incomplete writes', async (t) => {
  const failure = new Error('Write failed');
  for (const options of [
    { snapshot: { ...available, token: null } },
    { commitOperation: async () => { throw failure; } },
    { commitOperation: async () => undefined },
  ]) {
    const f = associationFixture(t, options);
    const next = t.mock.fn();
    await f.run(associationRequest, next);
    assert.equal(next.mock.callCount(), 1);
    assert.ok(next.mock.calls[0].arguments[0] instanceof Error);
    if (options.snapshot) assert.equal(f.commit.mock.callCount(), 0);
    assert.equal(f.res.statusCode, undefined);
  }
});

const assessment = { priority: 'critical', severity: 'major' };
const assessmentRequest = { user, params, body: assessment };

function assessmentFixture(t, overrides = {}) {
  const deps = {
    isValidId,
    authorizeAssessment: t.mock.fn(async () => ({ allowed: true, scope })),
    readAssessment: t.mock.fn(async () => ({ token })),
    commitAssessment: t.mock.fn(async () => 'committed'),
    ...overrides,
  };
  const handler = updateOutagePrioritySeverityController(deps);
  const res = makeResponse();
  const run = (request = assessmentRequest, next = assert.fail) => handler(request, res, next);
  return { ...deps, res, run };
}

test('assessment uses authenticated actor, scoped revision and only the two approved fields', async (t) => {
  const f = assessmentFixture(t);
  await f.run({ user, params, body: {
    ...assessment, acted_by: 999, token: 'fake', status: 'Closed', scope: 'all',
  } });
  assert.deepEqual(f.authorizeAssessment.mock.calls[0].arguments, [user, params.outageId, assessment]);
  assert.deepEqual(f.readAssessment.mock.calls[0].arguments, [params.outageId, scope]);
  assert.equal(f.commitAssessment.mock.callCount(), 1);
  assert.deepEqual(f.commitAssessment.mock.calls[0].arguments,
    [params.outageId, token, assessment, user.user_id, scope]);
  assert.equal(f.res.statusCode, 200);
  assert.deepEqual(f.res.body, { success: true, message: 'Assessment updated.', data: assessment });
});

for (const [label, request, status] of [
  ['missing identity', { user: undefined }, 401],
  ['invalid reference', { params: { outageId: 'invalid-ref' } }, 400],
  ['invalid priority', { body: { ...assessment, priority: 'major' } }, 400],
  ['invalid severity', { body: { ...assessment, severity: 'high' } }, 400],
  ['partial assessment', { body: { priority: 'low' } }, 400],
  ['empty assessment', { body: {} }, 400],
  ['malformed body', { body: [] }, 400],
]) {
  test('assessment rejects ' + label + ' before access', async (t) => {
    const f = assessmentFixture(t);
    await f.run({ ...assessmentRequest, ...request });
    assert.equal(f.res.statusCode, status);
    assert.equal(f.res.body.data, null);
    assert.equal(f.authorizeAssessment.mock.callCount(), 0);
    assert.equal(f.readAssessment.mock.callCount(), 0);
    assert.equal(f.commitAssessment.mock.callCount(), 0);
  });
}

test('assessment requires scoped write permission before reading', async (t) => {
  for (const decision of [{ allowed: false, scope }, { allowed: true }]) {
    const f = assessmentFixture(t, { authorizeAssessment: async () => decision });
    await f.run();
    assert.equal(f.res.statusCode, 403);
    assert.equal(f.readAssessment.mock.callCount(), 0);
    assert.equal(f.commitAssessment.mock.callCount(), 0);
  }
});

test('assessment returns 404 without writing a missing outage', async (t) => {
  const f = assessmentFixture(t, { readAssessment: async () => null });
  await f.run();
  assert.equal(f.res.statusCode, 404);
  assert.equal(f.commitAssessment.mock.callCount(), 0);
});

test('assessment returns 409 on a concurrent update without retrying', async (t) => {
  const f = assessmentFixture(t, { commitAssessment: t.mock.fn(async () => 'conflict') });
  await f.run();
  assert.equal(f.res.statusCode, 409);
  assert.equal(f.res.body.data, null);
  assert.equal(f.commitAssessment.mock.callCount(), 1);
});

test('assessment forwards read, revision and commit failures without success', async (t) => {
  const fail = async () => { throw new Error('Storage failure'); };
  for (const overrides of [
    { readAssessment: fail }, { readAssessment: async () => ({}) },
    { commitAssessment: fail }, { commitAssessment: async () => undefined },
  ]) {
    const f = assessmentFixture(t, overrides);
    const next = t.mock.fn();
    await f.run(assessmentRequest, next);
    if (overrides.readAssessment) assert.equal(f.commitAssessment.mock.callCount(), 0);
    assert.equal(next.mock.callCount(), 1);
    assert.ok(next.mock.calls[0].arguments[0] instanceof Error);
    assert.equal(f.res.statusCode, undefined);
  }
});

const statusRequest = { user, params, body: { to_status: 'Under Review' } };

const statusFixture = (t, overrides = {}, factory = updateOutageStatusController) => {
  const deps = {
    isValidId,
    readStatus: t.mock.fn(async () => ({ status: 'Reported', token })),
    authorizeTransition: t.mock.fn(async () => true),
    commitStatusChange: t.mock.fn(async () => 'committed'),
    ...overrides,
  };
  const handler = factory(deps);
  const res = makeResponse();
  const run = (request = statusRequest, next = assert.fail) => handler(request, res, next);
  return { ...deps, res, run };
};

const classificationRequest = { user, params, body: { ...assessment, reason: ' Reviewed ' } };
const classificationFixture = (t, overrides = {}) => statusFixture(t, {
  readStatus: t.mock.fn(async () => ({ status: 'Under Review', token })),
  authorizeClassification: t.mock.fn(async () => true),
  commitClassification: t.mock.fn(async () => 'committed'),
  ...overrides,
}, classifyOutageController);

test('classification commits the authorized assessment and authenticated history together', async (t) => {
  const f = classificationFixture(t);
  await f.run(classificationRequest);
  assert.deepEqual(f.readStatus.mock.calls[0].arguments, [params.outageId, user]);
  assert.deepEqual(f.authorizeClassification.mock.calls[0].arguments,
    [user, params.outageId, 'Under Review', 'Classified', assessment]);
  assert.equal(f.commitStatusChange.mock.callCount(), 0);
  assert.equal(f.commitClassification.mock.callCount(), 1);
  const [id, revision, history, changes] = f.commitClassification.mock.calls[0].arguments;
  assert.equal(id, params.outageId);
  assert.equal(revision, token);
  assert.deepEqual(changes, assessment);
  const data = { from_status: 'Under Review', to_status: 'Classified' };
  assert.ok(Number.isFinite(Date.parse(history.acted_at)));
  assert.deepEqual(history, { ...data, acted_by: user.user_id, reason: 'Reviewed', acted_at: history.acted_at });
  assert.equal(f.res.statusCode, 200);
  assert.deepEqual(f.res.body, { success: true, message: 'Outage classified.', data });
});

test('classification leaves assessment untouched when omitted', async (t) => {
  for (const body of [undefined, { reason: 'Reviewed' }]) {
    const f = classificationFixture(t);
    await f.run({ user, params, body });
    assert.equal(f.res.statusCode, 200);
    assert.equal(f.commitClassification.mock.calls[0].arguments[3], null);
  }
});

for (const [label, request, status] of [
  ['missing identity', { user: undefined }, 401],
  ['invalid ID', { params: { outageId: 'bad' } }, 400],
  ['malformed input', { body: [] }, 400],
  ['invalid priority', { body: { ...assessment, priority: 'major' } }, 400],
  ['invalid severity', { body: { ...assessment, severity: 'high' } }, 400],
  ['partial assessment', { body: { priority: 'low' } }, 400],
  ['actor spoofing', { body: { acted_by: 999 } }, 400],
  ['current status spoofing', { body: { from_status: 'Under Review' } }, 400],
  ['target override', { body: { to_status: 'Cancelled' } }, 400],
  ['unrelated fields', { body: { ...assessment, description: 'overwrite' } }, 400],
]) {
  test('classification rejects ' + label + ' before reading', async (t) => {
    const f = classificationFixture(t);
    await f.run({ ...classificationRequest, ...request });
    assert.equal(f.res.statusCode, status);
    assert.equal(f.readStatus.mock.callCount(), 0);
    assert.equal(f.commitClassification.mock.callCount(), 0);
  });
}

for (const [label, overrides, status] of [
  ['missing outage', { readStatus: async () => null }, 404],
  ['denied permission', { authorizeClassification: async () => false }, 403],
  ['wrong stored status', { readStatus: async () => ({ status: 'Reported', token }) }, 400],
  ['invalid reason', {}, 400],
]) {
  test('classification prevents writes for ' + label, async (t) => {
    const f = classificationFixture(t, overrides);
    await f.run(label === 'invalid reason' ? { user, params, body: { reason: 42 } } : classificationRequest);
    assert.equal(f.res.statusCode, status);
    assert.equal(f.res.body.data, null);
    assert.equal(f.commitClassification.mock.callCount(), 0);
    assert.equal(f.commitStatusChange.mock.callCount(), 0);
  });
}

test('classification returns 409 without retrying a stale write', async (t) => {
  const f = classificationFixture(t, { commitClassification: t.mock.fn(async () => 'conflict') });
  await f.run(classificationRequest);
  assert.equal(f.res.statusCode, 409);
  assert.equal(f.commitClassification.mock.callCount(), 1);
});

test('classification forwards atomic failures and unconfirmed commits without success', async (t) => {
  const failure = new Error('Transaction failed');
  for (const commitClassification of [async () => { throw failure; }, async () => undefined]) {
    const f = classificationFixture(t, { commitClassification });
    const next = t.mock.fn();
    await f.run(classificationRequest, next);
    assert.equal(next.mock.callCount(), 1);
    assert.ok(next.mock.calls[0].arguments[0] instanceof Error);
    assert.equal(f.res.statusCode, undefined);
    assert.equal(f.commitStatusChange.mock.callCount(), 0);
  }
});

test('commits one status and history change using stored state and authenticated actor', async (t) => {
  const f = statusFixture(t);
  await f.run({
    ...statusRequest,
    body: {
      ...statusRequest.body, reason: ' Review started ', acted_by: 999,
      from_status: 'Closed', current_status: 'Closed', acted_at: 'fake', token: 'fake',
    },
  });
  assert.deepEqual(f.readStatus.mock.calls[0].arguments, [params.outageId, user]);
  assert.deepEqual(f.authorizeTransition.mock.calls[0].arguments,
    [user, params.outageId, 'Reported', 'Under Review']);
  assert.equal(f.commitStatusChange.mock.callCount(), 1);
  const [id, expected, change] = f.commitStatusChange.mock.calls[0].arguments;
  assert.equal(id, params.outageId);
  assert.equal(expected, token);
  const data = { from_status: 'Reported', to_status: 'Under Review', reason: 'Review started' };
  assert.ok(Number.isFinite(Date.parse(change.acted_at)));
  assert.deepEqual(change, { ...data, acted_by: user.user_id, acted_at: change.acted_at });
  assert.equal(f.res.statusCode, 200);
  assert.deepEqual(f.res.body, { success: true, message: 'Status updated.', data });
});

for (const [scenario, request, status] of [
  ['missing authentication', { user: undefined, body: { acted_by: 7 } }, 401],
  ['invalid identifier', { params: { outageId: 'invalid-ref' } }, 400],
  ['missing target', { body: {} }, 400],
  ['invalid reason', { body: { ...statusRequest.body, reason: 42 } }, 400],
  ['spoofed transition from Restored', { body: { from_status: 'Restored', to_status: 'Closed' } }, 400],
]) {
  test('status change rejects ' + scenario + ' without writing', async (t) => {
    const f = statusFixture(t);
    await f.run({ ...statusRequest, ...request });
    assert.equal(f.res.statusCode, status);
    assert.equal(f.res.body.data, null);
    assert.equal(f.commitStatusChange.mock.callCount(), 0);
    if (!request.body?.to_status) assert.equal(f.readStatus.mock.callCount(), 0);
  });
}

test('status change denies unauthorized transitions without disclosing state', async (t) => {
  const f = statusFixture(t, { authorizeTransition: async () => false });
  await f.run();
  assert.equal(f.res.statusCode, 403);
  assert.deepEqual(f.res.body, { success: false, message: 'Access denied.', data: null });
  assert.equal(f.commitStatusChange.mock.callCount(), 0);
});

test('missing outage stops status change before authorization or write', async (t) => {
  const f = statusFixture(t, { readStatus: async () => null });
  await f.run();
  assert.equal(f.res.statusCode, 404);
  assert.equal(f.authorizeTransition.mock.callCount(), 0);
  assert.equal(f.commitStatusChange.mock.callCount(), 0);
});

for (const [status, target] of [
  ['Under Review', 'Classified'],
  ['Awaiting Crew', 'Crew Assigned'],
  ['Crew Assigned', 'Awaiting Crew'],
  ['Repair In Progress', 'Pending Restoration Approval'],
  ['Pending Restoration Approval', 'Repair In Progress'],
  ['Pending Restoration Approval', 'Restored'],
  ['Restored', 'Closed'],
]) {
  test('generic status blocks ' + status + ' to ' + target + ' even with permission', async (t) => {
    const f = statusFixture(t, { readStatus: async () => ({ status, token }) });
    await f.run({ user, params, body: { from_status: 'Reported', to_status: target, acted_by: 999 } });
    assert.deepEqual(f.authorizeTransition.mock.calls[0].arguments, [user, params.outageId, status, target]);
    assert.equal(f.res.statusCode, 403);
    assert.equal(f.res.body.data, null);
    assert.equal(f.commitStatusChange.mock.callCount(), 0);
  });
}

const fieldAssignment = { outageId: params.outageId, assignmentId: 'assignment-1', status: 'Accepted' };
const fieldSteps = [
  ['Crew Assigned', 'Response In Progress'],
  ['Response In Progress', 'Repair In Progress'],
];

for (const [status, target] of [['Classified', 'Awaiting Crew'], ...fieldSteps]) {
  test('generic status still permits authorized ' + status + ' to ' + target, async (t) => {
    const assignment = status === 'Classified' ? undefined : fieldAssignment;
    const f = statusFixture(t, {
      readStatus: async () => ({ status, token, assignment }),
      isValidAssignmentId: id => id === fieldAssignment.assignmentId,
      authorizeFieldAssignment: t.mock.fn(async () => true),
    });
    await f.run({ user, params, body: { to_status: target } });
    assert.equal(f.res.statusCode, 200);
    assert.equal(f.commitStatusChange.mock.callCount(), 1);
    if (assignment) {
      assert.deepEqual(f.authorizeFieldAssignment.mock.calls[0].arguments,
        [user, params.outageId, assignment.assignmentId, target]);
      assert.equal(f.commitStatusChange.mock.calls[0].arguments[3], assignment.assignmentId);
    } else {
      assert.equal(f.authorizeFieldAssignment.mock.callCount(), 0);
    }
  });
}

for (const [status, target] of fieldSteps) {
  const input = { user, params, body: { to_status: target, assignmentStatus: 'Accepted' } };
  const deps = {
    isValidAssignmentId: id => id === fieldAssignment.assignmentId,
    authorizeFieldAssignment: async () => true,
  };

  test(target + ' ignores spoofed acceptance and blocks unaccepted assignments', async (t) => {
    for (const state of [undefined, 'Pending', 'Rejected', 'Withdrawn', 'Completed', ['Accepted']]) {
      const assignment = { ...fieldAssignment, status: state };
      const f = statusFixture(t, { ...deps, readStatus: async () => ({ status, token, assignment }) });
      await f.run(input);
      assert.equal(f.res.statusCode, 409);
      assert.equal(f.commitStatusChange.mock.callCount(), 0);
    }
  });

  test(target + ' requires a valid assignment for this outage', async (t) => {
    for (const assignment of [null, { ...fieldAssignment, outageId: 'other' },
      { ...fieldAssignment, assignmentId: 'bad' }]) {
      const f = statusFixture(t, { ...deps, readStatus: async () => ({ status, token, assignment }) });
      await f.run(input);
      assert.equal(f.res.statusCode, 403);
      assert.equal(f.commitStatusChange.mock.callCount(), 0);
    }
  });

  test(target + ' fails closed without explicit assignment authorization', async (t) => {
    for (const authorizeFieldAssignment of [undefined, async () => false, async () => null]) {
      const f = statusFixture(t, {
        ...deps, authorizeFieldAssignment,
        readStatus: async () => ({ status, token, assignment: fieldAssignment }),
      });
      await f.run(input);
      assert.equal(f.res.statusCode, 403);
      assert.equal(f.commitStatusChange.mock.callCount(), 0);
    }
  });
}

test('crew rejection allows returning to Awaiting Crew and cannot cancel the outage', async (t) => {
  const f = statusFixture(t, { readStatus: async () => ({ status: 'Crew Assigned', token }) });
  await f.run({ user, params, body: { to_status: 'Cancelled' } });
  assert.equal(f.res.statusCode, 400);
  assert.equal(f.commitStatusChange.mock.callCount(), 0);
  // The valid return must record the rejection and outage change together.
  const commitRejection = t.mock.fn(async () => 'committed');
  const handler = rejectCrewAssignmentController({
    isValidId,
    isValidAssignmentId: id => id === 'previous',
    authorizeRejection: async () => ({ allowed: true, scope }),
    readRejection: async () => ({
      ...params, assignmentId: 'previous', status: 'Pending', token,
      outageStatus: 'Crew Assigned', returnToAwaitingCrew: true,
    }),
    commitRejection,
  });
  const res = makeResponse();
  await handler({
    user, params: { ...params, assignmentId: 'previous' }, body: { rejection_reason: 'Unsafe site' },
  }, res, assert.fail);
  assert.equal(res.statusCode, 200);
  assert.equal(commitRejection.mock.callCount(), 1);
  const [, , , rejection, change] = commitRejection.mock.calls[0].arguments;
  assert.equal(rejection.to_status, 'Rejected');
  assert.equal(change.to_status, 'Awaiting Crew');
});

test('status conflict returns 409 without retrying a stale change', async (t) => {
  const f = statusFixture(t, { commitStatusChange: t.mock.fn(async () => 'conflict') });
  await f.run();
  assert.equal(f.res.statusCode, 409);
  assert.equal(f.res.body.success, false);
  assert.equal(f.res.body.data, null);
  assert.equal(f.commitStatusChange.mock.callCount(), 1);
});

test('status or history write failure is forwarded without success', async (t) => {
  for (const failure of [new Error('Update failed'), new Error('History failed')]) {
    const f = statusFixture(t, { commitStatusChange: async () => { throw failure; } });
    const next = t.mock.fn();
    await f.run(statusRequest, next);
    assert.equal(next.mock.callCount(), 1);
    assert.equal(next.mock.calls[0].arguments[0], failure);
    assert.equal(f.res.statusCode, undefined);
  }
});

test('missing concurrency token or unconfirmed commit cannot produce success', async (t) => {
  for (const overrides of [
    { readStatus: async () => ({ status: 'Reported' }) },
    { commitStatusChange: async () => undefined },
  ]) {
    const f = statusFixture(t, overrides);
    const next = t.mock.fn();
    await f.run(statusRequest, next);
    if (overrides.readStatus) assert.equal(f.commitStatusChange.mock.callCount(), 0);
    assert.equal(next.mock.callCount(), 1);
    assert.ok(next.mock.calls[0].arguments[0] instanceof Error);
    assert.equal(f.res.statusCode, undefined);
  }
});
