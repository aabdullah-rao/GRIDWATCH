import test from 'node:test';
import assert from 'node:assert/strict';
import History from '../src/database/entities/outage-status-history.entity.js';
import Outage from '../src/database/entities/outage.entity.js';
import { createReadHistory } from '../src/modules/outages/persistence/outage-status-history.js';
import { getOutageStatusHistoryController } from '../src/modules/outages/controllers/outage.controller.js';

const id = '9223372036854775807';
const scope = Symbol('trusted');
const historyIds = ['9007199254740992', '9007199254740993'];
const first = {
  outage_id: id, outage_status_history_id: historyIds[0],
  from_status: null, to_status: 'New', changed_at: new Date('2026-12-01T17:00:00+05:00'),
  changed_by: '7', change_reason: 'private',
};
const second = {
  ...first, outage_status_history_id: historyIds[1], from_status: 'New', to_status: 'Reported',
};
const expected = [
  { from_status: null, to_status: 'New', acted_at: '2026-12-01T12:00:00.000Z' },
  { from_status: 'New', to_status: 'Reported', acted_at: '2026-12-01T12:00:00.000Z' },
];

function setup(t, { rows = [first, second], grant = {}, allowed = [id], exists = true } = {}) {
  const query = {
    select: t.mock.fn(() => query),
    where: t.mock.fn(() => query),
    andWhere: t.mock.fn(() => query),
    orderBy: t.mock.fn(() => query),
    addOrderBy: t.mock.fn(() => query),
    getMany: t.mock.fn(async () => rows),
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
    assert.equal(section, 'status-history');
    return { complete: true, outageId, section, historyIds, ...grant };
  });
  return { read: createReadHistory(resolve, authorize, db), authorize, query };
}

test('binds the BIGINT outage and event IDs and orders ties by the history primary key', async t => {
  const { read, query } = setup(t);
  assert.deepEqual(await read(id, scope), expected);
  assert.deepEqual(query.select.mock.calls[0].arguments[0], [
    'history.outage_id', 'history.outage_status_history_id',
    'history.from_status', 'history.to_status', 'history.changed_at',
  ]);
  assert.deepEqual(query.where.mock.calls[0].arguments, ['history.outage_id = :id', { id }]);
  assert.deepEqual(query.andWhere.mock.calls[0].arguments,
    ['history.outage_status_history_id = ANY(:historyIds)', { historyIds }]);
  assert.deepEqual(query.orderBy.mock.calls[0].arguments, ['history.changed_at', 'ASC']);
  assert.deepEqual(query.addOrderBy.mock.calls[0].arguments, ['history.outage_status_history_id', 'ASC']);
});

test('only a confirmed empty history returns an empty array', async t => {
  const f = setup(t, { rows: [], grant: { historyIds: [] } });
  assert.deepEqual(await f.read(id, scope), []);
  assert.equal(f.query.getMany.mock.callCount(), 1);
  await assert.rejects(setup(t, { rows: [] }).read(id, scope), TypeError);
});

test('invalid outage IDs and untrusted tokens cannot read history', async t => {
  const f = setup(t);
  for (const invalid of [7, '0', '01', '9223372036854775808', 'reference']) {
    await assert.rejects(f.read(invalid, scope), { status: 400 });
  }
  for (const token of [undefined, {}, 'all', Symbol('trusted')]) {
    await assert.rejects(f.read(id, token), { status: 403 });
  }
  assert.equal(f.authorize.mock.callCount(), 0);
  assert.equal(f.query.getMany.mock.callCount(), 0);
});

test('missing and inaccessible outages have the same result before history access', async t => {
  for (const options of [{ exists: false }, { allowed: ['21'] }]) {
    const f = setup(t, options);
    assert.equal(await f.read(id, scope), null);
    assert.equal(f.authorize.mock.callCount(), 0);
  }
});

test('outage visibility alone cannot authorize history', async t => {
  for (const grant of [{ complete: false }, { section: 'crews' }, { outageId: '21' },
    { historyIds: null }, { historyIds: ['1 OR TRUE'] }]) {
    const f = setup(t, { grant });
    await assert.rejects(f.read(id, scope), { status: 403 });
    assert.equal(f.query.getMany.mock.callCount(), 0);
  }
});

test('rejects unrelated, duplicate and malformed history rows', async t => {
  for (const rows of [null, {}, [first, first], [first, null],
    [first, { ...second, outage_id: '21' }], [first, { ...second, outage_status_history_id: '1' }],
    [first, { ...second, from_status: 'unknown' }], [first, { ...second, to_status: null }],
    [first, { ...second, from_status: null }], [first, { ...second, changed_at: 'invalid' }]]) {
    await assert.rejects(setup(t, { rows }).read(id, scope), TypeError);
  }
});

test('history database failure propagates without retry', async t => {
  const f = setup(t);
  const failure = new Error('read failed');
  f.query.getMany.mock.mockImplementation(async () => { throw failure; });
  await assert.rejects(f.read(id, scope), failure);
  assert.equal(f.query.getMany.mock.callCount(), 1);
});

test('controller returns the existing envelope and excludes actors, reasons and metadata', async t => {
  const { read } = setup(t);
  const handler = getOutageStatusHistoryController({
    authorizeHistory: () => ({ allowed: true, scope,
      project: rows => rows.map(row => ({ ...row, reason: 'private', acted_by: '7' })) }),
    readHistory: read,
  });
  const res = {
    status(code) { assert.equal(code, 200); return this; },
    json(body) { this.body = body; },
  };
  await handler({ user: { user_id: '7' }, params: { outageId: id } }, res, assert.fail);
  assert.deepEqual(res.body, { success: true, message: 'Status history retrieved.', data: expected });
});

test('withheld history cannot appear as a successful empty timeline', async t => {
  const handler = getOutageStatusHistoryController({
    authorizeHistory: () => ({ allowed: true, scope, project: () => [] }),
    readHistory: setup(t).read,
  });
  const res = { status(code) { assert.equal(code, 403); return this; }, json() {} };
  await handler({ user: { user_id: '7' }, params: { outageId: id } }, res, assert.fail);
});
