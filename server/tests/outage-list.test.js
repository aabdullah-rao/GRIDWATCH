import test from 'node:test';
import assert from 'node:assert/strict';
import Outage from '../src/database/entities/outage.entity.js';
import { createReadList } from '../src/modules/outages/persistence/outage-list.js';
import { listOutagesController } from '../src/modules/outages/controllers/outage.controller.js';
import { validateListQuery } from '../src/modules/outages/validators/outage.validator.js';

const scope = Symbol('approved');
const item = {
  outage_id: '9223372036854775807', outage_reference: 'ABC-123',
  outage_type: 'planned', priority: 'high', severity: 'major',
  current_status: 'Under Review', created_at: new Date('2026-12-01T12:00:00Z'),
};
const ids = [item.outage_id, '21', '22'];
const defaults = validateListQuery();

function setup(t, allowed = ids) {
  const conditions = [];
  const query = {
    select: t.mock.fn(() => query),
    where(sql, params) { conditions.push([sql, params]); return query; },
    andWhere(sql, params) { conditions.push([sql, params]); return query; },
    orderBy: t.mock.fn(() => query),
    addOrderBy: t.mock.fn(() => query),
    skip: t.mock.fn(() => query),
    take: t.mock.fn(() => query),
    getCount: t.mock.fn(async () => 1),
    getMany: t.mock.fn(async () => [{
      ...item, customer_name: 'private', description: 'private', reported_by: '7',
    }]),
  };
  const manager = {
    getRepository: t.mock.fn(entity => {
      assert.equal(entity, Outage);
      return { createQueryBuilder: alias => {
        assert.equal(alias, 'outage');
        return query;
      } };
    }),
  };
  const transaction = async (isolation, work) => {
    assert.equal(isolation, 'REPEATABLE READ');
    return work(manager);
  };
  const resolve = async (tx, token) => {
    assert.equal(tx, manager);
    return token === scope ? allowed : null;
  };
  const readList = createReadList(resolve, { transaction });
  return { readList, query, conditions, manager };
}

test('authorized list selects only seven fields and preserves BIGINT and default pagination', async t => {
  const { readList, query, conditions } = setup(t);
  const result = await readList(scope, defaults);
  assert.deepEqual(result, { records: [item], total: 1 });
  assert.deepEqual(conditions, [['outage.outage_id = ANY(:ids)', { ids }]]);
  assert.deepEqual(query.select.mock.calls[0].arguments[0], Object.keys(item).map(k => 'outage.' + k));
  assert.deepEqual(query.skip.mock.calls[0].arguments, [0]);
  assert.deepEqual(query.take.mock.calls[0].arguments, [20]);
  assert.deepEqual(query.orderBy.mock.calls[0].arguments, ['outage.created_at', 'DESC']);
  assert.deepEqual(query.addOrderBy.mock.calls[0].arguments, ['outage.outage_id', 'DESC']);
});

test('missing resolver, empty, client-supplied and unknown scopes cannot query outages', async t => {
  const { readList, manager } = setup(t);
  for (const invalid of [undefined, null, '', {}, [], '1=1', { ids }, Symbol('approved')]) {
    await assert.rejects(readList(invalid, defaults), { status: 403 });
  }
  await assert.rejects(createReadList(null, {})(scope, defaults), { status: 403 });
  assert.equal(manager.getRepository.mock.callCount(), 0);
});

test('invalid resolver results fail closed before count or retrieval', async t => {
  for (const invalid of [null, true, {}, 'all', ['1', '2 OR TRUE'], [7], ['9223372036854775808']]) {
    const { readList, manager } = setup(t, invalid);
    await assert.rejects(readList(scope, defaults), { status: 403 });
    assert.equal(manager.getRepository.mock.callCount(), 0);
  }
});

test('an authorized empty ID set has no rows and no count query', async t => {
  const { readList, manager } = setup(t, []);
  assert.deepEqual(await readList(scope, defaults), { records: [], total: 0 });
  assert.equal(manager.getRepository.mock.callCount(), 0);
});

test('reference search binds literal wildcards, backslashes and quotes as an ILIKE parameter', async t => {
  const { readList, conditions } = setup(t);
  await readList(scope, validateListQuery({ search: " Ab%_\\' " }));
  assert.deepEqual(conditions[1], [
    'outage.outage_reference ILIKE :pattern', { pattern: "%Ab\\%\\_\\\\'%" },
  ]);
});

for (const field of ['outage_type', 'priority', 'severity', 'current_status']) {
  test('binds the individual ' + field + ' filter after the scope', async t => {
    const { readList, conditions } = setup(t);
    const filter = { [field]: item[field] };
    await readList(scope, validateListQuery(filter));
    assert.deepEqual(conditions, [
      ['outage.outage_id = ANY(:ids)', { ids }],
      ['outage.' + field + ' = :' + field, filter],
    ]);
  });
}

test('controller uses identical scoped filters for count and page, with pagination only on rows', async t => {
  const { readList, conditions, query } = setup(t);
  const expected = [
    ['outage.outage_id = ANY(:ids)', { ids }],
    ['outage.outage_reference ILIKE :pattern', { pattern: '%ab%' }],
    ['outage.outage_type = :outage_type', { outage_type: 'planned' }],
    ['outage.priority = :priority', { priority: 'high' }],
    ['outage.severity = :severity', { severity: 'major' }],
    ['outage.current_status = :current_status', { current_status: 'Under Review' }],
  ];
  query.getCount.mock.mockImplementation(async () => {
    assert.deepEqual(conditions, expected);
    assert.equal(query.skip.mock.callCount(), 0);
    assert.equal(query.take.mock.callCount(), 0);
    return 3;
  });
  query.getMany.mock.mockImplementation(async () => {
    assert.deepEqual(conditions, expected);
    assert.deepEqual(query.skip.mock.calls[0].arguments, [2]);
    assert.deepEqual(query.take.mock.calls[0].arguments, [2]);
    return [item];
  });
  const handler = listOutagesController({
    authorizeList: () => ({ allowed: true, scope, project: rows => rows }), readList,
  });
  const req = {
    user: { user_id: '7' },
    query: {
      page: '2', limit: '2', search: ' ab ', outage_type: 'planned',
      priority: 'high', severity: 'major', current_status: 'Under Review',
    },
  };
  const res = {
    status(code) { assert.equal(code, 200); return this; },
    json(body) { this.body = body; },
  };
  await handler(req, res, assert.fail);
  assert.deepEqual(res.body, {
    success: true, message: 'Outages retrieved.',
    data: [{ ...item, created_at: item.created_at.toISOString() }],
    meta: { page: 2, limit: 2, total: 3, totalPages: 2 },
  });
});

test('zero matches and pages past the end retain the authorized count', async t => {
  for (const total of [0, 3]) {
    const { readList, query } = setup(t);
    query.getCount.mock.mockImplementation(async () => total);
    const result = await readList(scope, validateListQuery({ page: '2' }));
    assert.deepEqual(result, { records: [], total });
    assert.equal(query.getMany.mock.callCount(), 0);
  }
});

test('missing pagination cannot trigger an unbounded read', async t => {
  const { readList, manager } = setup(t);
  await assert.rejects(readList(scope, {}), /pagination/);
  assert.equal(manager.getRepository.mock.callCount(), 0);
});

test('count and page failures propagate to the caller', async t => {
  for (const method of ['getCount', 'getMany']) {
    const { readList, query } = setup(t);
    const failure = new Error('Query failed');
    query[method].mock.mockImplementation(async () => { throw failure; });
    await assert.rejects(readList(scope, defaults), failure);
    if (method === 'getCount') assert.equal(query.getMany.mock.callCount(), 0);
  }
});
