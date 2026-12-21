import test from 'node:test';
import assert from 'node:assert/strict';
import Outage from '../src/database/entities/outage.entity.js';
import History from '../src/database/entities/assignment-history.entity.js';
import { createReadAssignmentHistory } from '../src/modules/outages/persistence/crew-assignment-history.js';
import { getCrewAssignmentHistoryController } from '../src/modules/outages/controllers/crew-assignment.controller.js';

const id = '9223372036854775807';
const scope = Symbol('verified');
const first = '9007199254740993';
const second = '9007199254740994';
const historyIds = ['31', '32', '33', '34'];
const assignmentIds = [first, first, second, second];
const events = [
  { assignmentId: first, from_status: null, to_status: 'Pending', acted_at: '2026-12-17T08:00:00.000Z' },
  { assignmentId: first, from_status: 'Pending', to_status: 'Rejected', acted_at: '2026-12-17T08:10:00.000Z' },
  { assignmentId: second, from_status: null, to_status: 'Pending', acted_at: '2026-12-17T08:10:00.000Z' },
  { assignmentId: second, from_status: 'Pending', to_status: 'Accepted', acted_at: '2026-12-17T08:15:00.000Z' },
];
const rows = events.map((event, i) => ({
  outage_id: id, crew_assignment_id: event.assignmentId, assignment_history_id: historyIds[i],
  from_status: event.from_status, to_status: event.to_status, acted_at: new Date(event.acted_at),
  acted_by: '42', reason: 'private', technician_name: 'private', previous_assignment_id: '1',
}));

function setup(t, { grant = {}, allowed = [id], exists = true } = {}) {
  const query = {
    innerJoin: t.mock.fn(() => query),
    select: t.mock.fn(() => query),
    where: t.mock.fn(() => query),
    andWhere: t.mock.fn(() => query),
    orderBy: t.mock.fn(() => query),
    addOrderBy: t.mock.fn(() => query),
    getRawMany: t.mock.fn(async () => rows),
  };
  const outage = {
    select: () => outage, where: () => outage, andWhere: () => outage,
    getOne: async () => exists ? { outage_id: id } : null,
  };
  const manager = {
    getRepository(entity) {
      if (entity === Outage) return { createQueryBuilder: () => outage };
      assert.equal(entity, History);
      return { createQueryBuilder: () => query };
    },
  };
  const db = { transaction(level, work) {
    assert.equal(level, 'REPEATABLE READ');
    return work(manager);
  } };
  const resolve = (tx, token) => token === scope ? allowed : null;
  const authorize = t.mock.fn(async (tx, token, outageId, section) => {
    assert.equal(tx, manager);
    assert.equal(token, scope);
    assert.equal(outageId, id);
    assert.equal(section, 'assignment-history');
    return { complete: true, outageId, section, historyIds, assignmentIds, ...grant };
  });
  return { read: createReadAssignmentHistory(resolve, authorize, db), query, authorize };
}

test('history preserves attempts, BIGINTs, null initial statuses and UTC without inferring links', async t => {
  const { read, query } = setup(t);
  query.getRawMany.mock.mockImplementation(async () => [
    { ...rows[0], acted_at: new Date('2026-12-17T13:00:00+05:00') }, ...rows.slice(1),
  ]);
  assert.deepEqual(await read(id, scope), events);
  assert.equal(query.getRawMany.mock.callCount(), 1);
  assert.doesNotMatch(query.select.mock.calls[0].arguments[0].join(), /reason|acted_by|technician|previous/);
});

test('history query binds the outage and exact event-assignment pairs and breaks timestamp ties', async t => {
  const { read, query } = setup(t);
  await read(id, scope);
  assert.deepEqual(query.innerJoin.mock.calls[0].arguments, ['history.crew_assignment', 'assignment']);
  assert.deepEqual(query.where.mock.calls[0].arguments, ['assignment.outage_id = :id', { id }]);
  const [sql, params] = query.andWhere.mock.calls[0].arguments;
  assert.match(sql, /history.assignment_history_id, history.crew_assignment_id/);
  assert.match(sql, /unnest.*:historyIds.*:assignmentIds/);
  assert.deepEqual(params, { historyIds, assignmentIds });
  assert.deepEqual(query.orderBy.mock.calls[0].arguments, ['history.acted_at', 'ASC']);
  assert.deepEqual(query.addOrderBy.mock.calls[0].arguments, ['history.assignment_history_id', 'ASC']);
});

test('confirmed empty grant skips the history query', async t => {
  const f = setup(t, { grant: { historyIds: [], assignmentIds: [] } });
  assert.deepEqual(await f.read(id, scope), []);
  assert.equal(f.query.getRawMany.mock.callCount(), 0);
});

test('invalid identifiers and untrusted scope cannot reach history authorization', async t => {
  const f = setup(t);
  for (const bad of [1, '0', '01', '9223372036854775808', '1 OR TRUE']) {
    await assert.rejects(f.read(bad, scope), { status: 400 });
  }
  for (const bad of [null, undefined, {}, Symbol('verified')]) {
    await assert.rejects(f.read(id, bad), { status: 403 });
  }
  assert.equal(f.authorize.mock.callCount(), 0);
});

test('missing and out-of-scope outages return null without reading events', async t => {
  for (const options of [{ exists: false }, { allowed: ['1'] }]) {
    const f = setup(t, options);
    assert.equal(await f.read(id, scope), null);
    assert.equal(f.authorize.mock.callCount(), 0);
  }
});

test('denied, incomplete, mismatched or duplicate grants cannot retrieve events', async t => {
  for (const grant of [{ complete: false }, { section: 'crews' }, { outageId: '7' },
    { historyIds: undefined }, { assignmentIds: [] }, { assignmentIds: ['invalid'] },
    { historyIds: ['31', '31', '33', '34'] }]) {
    const f = setup(t, { grant });
    await assert.rejects(f.read(id, scope), { status: 403 });
    assert.equal(f.query.getRawMany.mock.callCount(), 0);
  }
});

test('history rejects cross-outage and cross-assignment substitutions and duplicate events', async t => {
  const f = setup(t);
  for (const change of [{ outage_id: '99' }, { crew_assignment_id: second },
    { assignment_history_id: '99' }, { assignment_history_id: '32' }]) {
    f.query.getRawMany.mock.mockImplementation(async () => [{ ...rows[0], ...change }, ...rows.slice(1)]);
    await assert.rejects(f.read(id, scope), TypeError);
  }
});

test('missing events, invalid timestamps and unknown statuses fail closed', async t => {
  const f = setup(t);
  const invalid = [null, {}, []];
  for (const change of [{ acted_at: null }, { from_status: 'bad' }, { to_status: 'invalid' }]) {
    invalid.push([{ ...rows[0], ...change }, ...rows.slice(1)]);
  }
  for (const result of invalid) {
    f.query.getRawMany.mock.mockImplementation(async () => result);
    await assert.rejects(f.read(id, scope), TypeError);
  }
});

test('query failure propagates without an unrestricted retry', async t => {
  const f = setup(t);
  const error = new Error('query failed');
  f.query.getRawMany.mock.mockImplementation(async () => { throw error; });
  await assert.rejects(f.read(id, scope), error);
  assert.equal(f.query.getRawMany.mock.callCount(), 1);
});

test('controller keeps the event envelope and refuses to present withheld history as empty', async t => {
  for (const withheld of [false, true]) {
    const handler = getCrewAssignmentHistoryController({
      authorizeAssignmentHistory: () => ({ allowed: true, scope, project: data => withheld ? [] : data }),
      readAssignmentHistory: setup(t).read,
    });
    const res = {
      status(code) { this.code = code; return this; },
      json(body) { this.body = body; },
    };
    await handler({ user: { user_id: '7' }, params: { outageId: id } }, res, assert.fail);
    assert.equal(res.code, withheld ? 403 : 200);
    if (withheld) assert.equal(res.body.data, null);
    else assert.deepEqual(res.body, { success: true, message: 'Assignment history retrieved.', data: events });
  }
});
