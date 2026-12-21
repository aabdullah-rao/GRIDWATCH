import test from 'node:test';
import assert from 'node:assert/strict';
import Outage from '../src/database/entities/outage.entity.js';
import History from '../src/database/entities/outage-status-history.entity.js';
import { createPersistOutage } from '../src/modules/outages/persistence/outage-registration.js';
import { prepareOutageData } from '../src/modules/outages/services/outage.service.js';
import { createOutageController } from '../src/modules/outages/controllers/outage.controller.js';

const actor = '9223372036854775807';
const outageId = '9007199254740993';
const body = {
  outage_type: 'planned', description: ' Maintenance ', priority: 'high', severity: 'major',
  customer_name: ' Example ', customer_phone: '123', customer_email: 'a@example.test',
  planned_start_at: '2027-01-01T10:00:00Z', estimated_restoration_at: '2027-01-01T12:00:00Z',
  reported_by: '3', current_status: 'Reported', outage_id: '4', zone_ids: ['1'],
};
const data = prepareOutageData(body, actor).data;

function setup(t) {
  const save = t.mock.fn(async (entity, row) => ({ ...row, outage_id: outageId, created_at: 'internal' }));
  const insert = t.mock.fn(async () => ({}));
  const transaction = t.mock.fn(async (isolation, work) => work({ save, insert }));
  const authorize = t.mock.fn(async () => true);
  const persist = createPersistOutage(authorize, { transaction });
  return { save, insert, transaction, authorize, persist };
}

test('registers a New outage and initial history with the same trusted BIGINT actor', async t => {
  const f = setup(t);
  const result = await f.persist(data);
  assert.equal(f.transaction.mock.callCount(), 1);
  assert.equal(f.transaction.mock.calls[0].arguments[0], 'READ COMMITTED');
  assert.deepEqual(f.authorize.mock.calls[0].arguments, [{ save: f.save, insert: f.insert }, actor, data]);
  const reference = result.outage_reference;
  assert.match(reference, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(f.save.mock.calls[0].arguments, [Outage, {
    outage_reference: reference, current_status: 'New', reported_by: actor,
    outage_type: 'planned', description: 'Maintenance', priority: 'high', severity: 'major',
    customer_name: 'Example', customer_phone: '123', customer_email: body.customer_email,
    planned_start_at: body.planned_start_at, estimated_restoration_at: body.estimated_restoration_at,
  }]);
  assert.equal(f.insert.mock.callCount(), 1);
  assert.deepEqual(f.insert.mock.calls[0].arguments, [History, {
    outage_id: outageId, from_status: null, to_status: 'New', changed_by: actor,
  }]);
  assert.deepEqual(result, {
    outage_id: outageId, outage_reference: reference, outage_type: 'planned',
    priority: 'high', severity: 'major', current_status: 'New',
  });
});

test('denied registration makes no writes', async t => {
  const f = setup(t);
  f.authorize.mock.mockImplementation(async () => false);
  await assert.rejects(f.persist(data), { status: 403 });
  assert.equal(f.save.mock.callCount(), 0);
  assert.equal(f.insert.mock.callCount(), 0);
});

test('a numeric generated ID fails before history can record a rounded ID', async t => {
  const f = setup(t);
  f.save.mock.mockImplementation(async () => ({ outage_id: 42 }));
  await assert.rejects(f.persist(data), /identifier/);
  assert.equal(f.insert.mock.callCount(), 0);
});

test('history errors escape the transaction callback', async t => {
  const f = setup(t);
  const failure = new Error('history failed');
  f.insert.mock.mockImplementation(async () => { throw failure; });
  await assert.rejects(f.persist(data), failure);
  assert.equal(f.transaction.mock.callCount(), 1);
});

test('commit failure reaches next without sending HTTP 201', async t => {
  const f = setup(t);
  const failure = new Error('commit failed');
  f.transaction.mock.mockImplementation(async (isolation, work) => {
    await work({ save: f.save, insert: f.insert });
    throw failure;
  });
  const next = t.mock.fn();
  const status = t.mock.fn();
  await createOutageController(f.persist)({ user: { user_id: actor }, body }, { status }, next);
  assert.equal(status.mock.callCount(), 0);
  assert.equal(next.mock.calls[0].arguments[0], failure);
});

const constraint = 'UQ_23289406bf949408c81525c9054';
const collision = { driverError: { code: '23505', constraint } };

test('reference collision retries with a fresh transaction, policy check and UUID', async t => {
  const f = setup(t);
  f.save.mock.mockImplementationOnce(async () => { throw collision; });
  const result = await f.persist(data);
  assert.equal(f.transaction.mock.callCount(), 2);
  assert.equal(f.authorize.mock.callCount(), 2);
  assert.notEqual(f.save.mock.calls[0].arguments[1].outage_reference, result.outage_reference);
  assert.equal(f.insert.mock.callCount(), 1);
});

test('repeated reference collisions stop after three attempts', async t => {
  const f = setup(t);
  f.save.mock.mockImplementation(async () => { throw collision; });
  await assert.rejects(f.persist(data), /Unable to allocate/);
  assert.equal(f.transaction.mock.callCount(), 3);
  assert.equal(f.insert.mock.callCount(), 0);
});

test('unrelated outage save failures never retry or insert history', async t => {
  for (const error of [{ code: '23505', constraint: 'other' }, { code: '23503', constraint }]) {
    const f = setup(t);
    f.save.mock.mockImplementation(async () => { throw error; });
    await assert.rejects(f.persist(data), failure => failure === error);
    assert.equal(f.transaction.mock.callCount(), 1);
    assert.equal(f.insert.mock.callCount(), 0);
  }
});

for (const [field, limit] of [['customer_name', 120], ['customer_phone', 30], ['customer_email', 254]]) {
  test(field + ' accepts its character limit and rejects one extra character', () => {
    const suffix = field === 'customer_email' ? '@example.test' : '';
    const letter = field === 'customer_name' ? String.fromCodePoint(0x10400) : 'a';
    const value = letter.repeat(limit - suffix.length) + suffix;
    assert.equal(prepareOutageData({ ...body, [field]: value }, actor).success, true);
    const invalid = prepareOutageData({ ...body, [field]: 'a' + value }, actor);
    assert.deepEqual(invalid.errors, [field + ' must be at most ' + limit + ' characters.']);
  });
}
