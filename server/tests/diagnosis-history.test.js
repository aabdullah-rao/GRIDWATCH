import test from 'node:test';
import assert from 'node:assert/strict';
import Outage from '../src/database/entities/outage.entity.js';
import Assignment from '../src/database/entities/crew-assignment.entity.js';
import Diagnosis from '../src/database/entities/outage-diagnosis.entity.js';
import { createReadDiagnosisHistory } from '../src/modules/outages/persistence/diagnosis-history.js';
import { getDiagnosisHistoryController } from '../src/modules/outages/controllers/diagnosis.controller.js';

const scope = Symbol('trusted');
const outageId = '9223372036854775807';
const assignmentId = '9007199254740993';
const pair = { outage_id: outageId, crew_assignment_id: assignmentId };
const diagnosisIds = ['9007199254740994', '9007199254740995'];
const fields = ['fault_category', 'root_cause_category_id', 'arrived_at', 'diagnosed_at',
  'repair_started_at', 'repair_completed_at'];
const entry = {
  fault_category: null, root_cause_category_id: '9007199254740996', arrived_at: null,
  diagnosed_at: '2026-12-01T12:00:00.000Z', repair_started_at: null, repair_completed_at: null,
};
const rows = diagnosisIds.map(diagnosis_id => ({
  ...pair, ...entry, diagnosis_id, diagnosed_at: new Date('2026-12-01T17:00:00+05:00'),
  diagnosis_details: 'private notes', repair_activity: 'private repair', recorded_by: '7',
}));

function setup(t, { grant = {}, assignment = pair, exists = true, allowed = [outageId] } = {}) {
  function builder() {
    const q = {};
    for (const method of ['select', 'where', 'andWhere', 'orderBy', 'addOrderBy']) {
      q[method] = t.mock.fn(() => q);
    }
    return q;
  }
  const outage = builder();
  outage.getOne = async () => exists ? { outage_id: outageId } : null;
  const attempt = builder();
  attempt.getOne = t.mock.fn(async () => assignment);
  const diagnoses = builder();
  diagnoses.getMany = t.mock.fn(async () => rows);
  const queries = new Map([[Outage, outage], [Assignment, attempt], [Diagnosis, diagnoses]]);
  const manager = {
    getRepository: entity => ({ createQueryBuilder: () => queries.get(entity) }),
  };
  const db = { transaction(level, work) {
    assert.equal(level, 'REPEATABLE READ');
    return work(manager);
  } };
  const resolve = (tx, token) => token === scope ? allowed : null;
  const authorize = t.mock.fn(async (tx, token, id, section, requested) => {
    assert.equal(tx, manager);
    assert.equal(token, scope);
    assert.equal(id, outageId);
    assert.equal(requested, assignmentId);
    assert.equal(section, 'diagnosis-history');
    return { complete: true, section, outageId, assignmentId, assignmentIds: [assignmentId],
      diagnosisIds, fields, ...grant };
  });
  const read = createReadDiagnosisHistory(resolve, authorize, db);
  return { read, run: () => read(outageId, assignmentId, scope), authorize, attempt, diagnoses };
}

test('history preserves multiple records, UTC, nullable fields and BIGINT references', async t => {
  const f = setup(t);
  assert.deepEqual(await f.run(), { outageId, assignmentId, entries: [entry, entry] });
  assert.equal(f.diagnoses.getMany.mock.callCount(), 1);
  const selected = f.diagnoses.select.mock.calls[0].arguments[0];
  assert.doesNotMatch(selected.join(), /recorded_by|diagnosis_details|repair_activity/);
});

test('binds both relationships and permitted IDs and orders ties by diagnosis ID', async t => {
  const { run, attempt, diagnoses } = setup(t);
  await run();
  for (const [query, alias] of [[attempt, 'assignment'], [diagnoses, 'diagnosis']]) {
    assert.deepEqual(query.where.mock.calls[0].arguments,
      [alias + '.outage_id = :outageId', { outageId }]);
    assert.deepEqual(query.andWhere.mock.calls[0].arguments,
      [alias + '.crew_assignment_id = :assignmentId', { assignmentId }]);
  }
  assert.deepEqual(attempt.andWhere.mock.calls[1].arguments,
    ['assignment.crew_assignment_id = ANY(:assignmentIds)', { assignmentIds: [assignmentId] }]);
  assert.deepEqual(diagnoses.andWhere.mock.calls[1].arguments,
    ['diagnosis.diagnosis_id = ANY(:diagnosisIds)', { diagnosisIds }]);
  assert.deepEqual(diagnoses.orderBy.mock.calls[0].arguments, ['diagnosis.diagnosed_at', 'ASC']);
  assert.deepEqual(diagnoses.addOrderBy.mock.calls[0].arguments, ['diagnosis.diagnosis_id', 'ASC']);
});

test('rejects invalid path IDs and untrusted scopes before disclosure checks', async t => {
  const f = setup(t);
  for (const invalid of [7, '0', '01', '9223372036854775808', '1 OR TRUE']) {
    await assert.rejects(f.read(invalid, assignmentId, scope), { status: 400 });
    await assert.rejects(f.read(outageId, invalid, scope), { status: 400 });
  }
  await assert.rejects(f.read(outageId, assignmentId, {}), { status: 403 });
  assert.equal(f.authorize.mock.callCount(), 0);
});

test('missing or inaccessible outage and missing or unrelated assignment prevent diagnosis lookup', async t => {
  for (const options of [{ exists: false }, { allowed: [] }, { assignment: null },
    { assignment: { ...pair, outage_id: '4' } }, { assignment: { ...pair, crew_assignment_id: '5' } }]) {
    const f = setup(t, options);
    assert.equal(await f.run(), null);
    assert.equal(f.diagnoses.getMany.mock.callCount(), 0);
  }
});

test('assignment, diagnosis and field grants are all mandatory', async t => {
  for (const grant of [{ complete: false }, { section: 'crews' }, { assignmentId: '3' },
    { assignmentIds: [] }, { diagnosisIds: null }, { diagnosisIds: ['1', '1'] },
    { fields: [] }, { fields: Array(1) }, { fields: ['arrived_at', 'arrived_at'] }, { fields: ['recorded_by'] }, { fields: ['diagnosis_id'] }]) {
    const f = setup(t, { grant });
    await assert.rejects(f.run(), { status: 403 });
    assert.equal(f.diagnoses.getMany.mock.callCount(), 0);
  }
});

test('confirmed empty disclosure still verifies the assignment', async t => {
  const f = setup(t, { grant: { diagnosisIds: [] } });
  assert.deepEqual(await f.run(), { outageId, assignmentId, entries: [] });
  assert.equal(f.attempt.getOne.mock.callCount(), 1);
  assert.equal(f.diagnoses.getMany.mock.callCount(), 0);
});

test('rejects cross-outage, cross-assignment, unauthorized or malformed diagnosis rows', async t => {
  const f = setup(t);
  for (const change of [{ outage_id: '1' }, { crew_assignment_id: '2' }, { crew_assignment_id: null },
    { diagnosis_id: '3' }, { diagnosis_id: diagnosisIds[1] }, { diagnosed_at: null },
    { root_cause_category_id: 7 }, { repair_started_at: 'bad' }, { fault_category: {} }]) {
    f.diagnoses.getMany.mock.mockImplementation(async () => [{ ...rows[0], ...change }, rows[1]]);
    await assert.rejects(f.run(), TypeError);
  }
  f.diagnoses.getMany.mock.mockImplementation(async () => []);
  await assert.rejects(f.run(), TypeError);
});

test('query failures propagate without fallback', async t => {
  const f = setup(t);
  const error = new Error('read failed');
  f.diagnoses.getMany.mock.mockImplementation(async () => { throw error; });
  await assert.rejects(f.run(), error);
  assert.equal(f.diagnoses.getMany.mock.callCount(), 1);
});

test('controller requires authentication, projects permitted text and rejects fully withheld history', async t => {
  const f = setup(t, { grant: { fields: ['diagnosis_details', 'repair_activity'] } });
  const req = { user: { user_id: '7' }, params: { outageId, assignmentId } };
  for (const status of [401, 403, 200]) {
    const handler = getDiagnosisHistoryController({
      authorizeDiagnosisHistory: () => ({ allowed: true, scope, project(entries) {
        assert.deepEqual(entries[0], { diagnosis_details: 'private notes', repair_activity: 'private repair' });
        return status === 403 ? [] : [{ diagnosis_details: 'Redacted', fault_category: 'hidden', recorded_by: '7', diagnosis_id: '3' }];
      } }),
      readDiagnosisHistory: f.read,
    });
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await handler(status === 401 ? { params: req.params } : req, res, assert.fail);
    assert.equal(res.code, status);
    if (status === 200) assert.deepEqual(res.body, {
      success: true, message: 'Diagnosis and repair history retrieved.', data: [{ diagnosis_details: 'Redacted' }],
    });
    else assert.equal(res.body.data, null);
  }
});
