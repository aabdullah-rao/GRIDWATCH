import test from 'node:test';
import assert from 'node:assert/strict';
import Outage from '../src/database/entities/outage.entity.js';
import { createReadList, createReadDetail } from '../src/modules/outages/persistence/outage-list.js';
import { listOutagesController, getOutageController } from '../src/modules/outages/controllers/outage.controller.js';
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
    getOne: t.mock.fn(async () => item),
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
  const readDetail = createReadDetail(resolve, { transaction });
  return { readList, readDetail, query, conditions, manager };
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

test('detail binds both scope and internal BIGINT ID and exposes only the overview', async t => {
  const { readDetail, query, conditions } = setup(t);
  query.getOne.mock.mockImplementation(async () => ({
    ...item, created_at: new Date('2026-12-01T17:00:00+05:00'),
    customer_name: 'private', customer_phone: 'private', customer_email: 'private',
    description: 'private', reported_by: '7', reported_at: new Date('2026-11-30'),
    planned_start_at: null, actual_restoration_at: null, version: 1,
  }));
  const result = await readDetail(item.outage_id, scope);
  assert.deepEqual(result, { ...item, created_at: '2026-12-01T12:00:00.000Z' });
  assert.deepEqual(query.select.mock.calls[0].arguments[0], Object.keys(item).map(k => 'outage.' + k));
  assert.deepEqual(conditions, [
    ['outage.outage_id = ANY(:ids)', { ids }],
    ['outage.outage_id = :id', { id: item.outage_id }],
  ]);
});

test('detail refuses public references, malformed and overflowing IDs before lookup', async t => {
  const { readDetail, manager } = setup(t);
  for (const id of [item.outage_reference, 21, '0', '01', '21 OR TRUE', '9223372036854775808']) {
    await assert.rejects(readDetail(id, scope), { status: 400 });
  }
  assert.equal(manager.getRepository.mock.callCount(), 0);
});

test('detail rejects missing, forged and unsupported scopes before reading records', async t => {
  const { readDetail, manager } = setup(t);
  for (const token of [undefined, null, {}, { ids }, 'all', Symbol('approved')]) {
    await assert.rejects(readDetail('21', token), { status: 403 });
  }
  assert.equal(manager.getRepository.mock.callCount(), 0);
  const invalid = setup(t, ['21', 'invalid']);
  await assert.rejects(invalid.readDetail('21', scope), { status: 403 });
  assert.equal(invalid.manager.getRepository.mock.callCount(), 0);
});

test('detail gives the same 404 for missing and out-of-scope records', async t => {
  for (const allowed of [[], ['22'], ['21']]) {
    const { readDetail, query } = setup(t, allowed);
    query.getOne.mock.mockImplementation(async () => null);
    const handler = getOutageController({
      authorizeDetail: () => ({ allowed: true, scope, project: assert.fail }), readDetail,
    });
    const res = {
      status(code) { assert.equal(code, 404); return this; },
      json(body) { this.body = body; },
    };
    await handler({ user: { user_id: '7' }, params: { outageId: '21' } }, res, assert.fail);
    assert.deepEqual(res.body, { success: false, message: 'Outage not found.', data: null });
    assert.equal(query.getOne.mock.callCount(), allowed.includes('21') ? 1 : 0);
  }
});

test('detail rejects mismatched IDs, missing fields and invalid timestamps', async t => {
  const { readDetail, query } = setup(t);
  for (const row of [undefined, { ...item, outage_id: '21' }, { outage_id: item.outage_id },
    { ...item, created_at: null }, { ...item, created_at: 'invalid' }]) {
    query.getOne.mock.mockImplementation(async () => row);
    await assert.rejects(readDetail(item.outage_id, scope), TypeError);
  }
});

test('detail query failures propagate without an unrestricted retry', async t => {
  const { readDetail, query } = setup(t);
  const failure = new Error('Read failed');
  query.getOne.mock.mockImplementation(async () => { throw failure; });
  await assert.rejects(readDetail(item.outage_id, scope), failure);
  assert.equal(query.getOne.mock.callCount(), 1);
});

test('detail controller rejects an ID substitution before or after projection', async t => {
  for (const substituteBefore of [true, false]) {
    const handler = getOutageController({
      authorizeDetail: () => ({ allowed: true, scope, project: row => ({ ...row, outage_id: '22' }) }),
      readDetail: async () => ({ ...item, outage_id: substituteBefore ? '22' : '21' }),
    });
    const next = t.mock.fn();
    await handler({ user: { user_id: '7' }, params: { outageId: '21' } }, { status: assert.fail }, next);
    assert.match(next.mock.calls[0].arguments[0].message, /identifier/);
  }
});
