import assert from 'node:assert/strict';
import test from 'node:test';
import { isValidId } from '../src/utils/id.js';
import {
  requireOutageOwner, requireIndependentReviewer, requireActiveCrewMember,
  requireCrewLeader, requireAssignmentMember, requireAssignmentDiagnosis,
} from '../src/services/record-authorization.service.js';

const invalid = [null, undefined, {}, 1, 1n, '0', '01', '-1', '+2', '1.2', ' 2', '2 ',
  '1e2', '', '9223372036854775808', '10000000000000000000'];
const target = { outageId: '1', assignmentId: '2', diagnosisId: '3' };
const actor = { user_id: '4' };

test('positive PostgreSQL BIGINT validation requires canonical decimal strings', () => {
  for (const id of ['1', '9007199254740993', '9223372036854775807']) assert.equal(isValidId(id), true);
  for (const id of invalid) assert.equal(isValidId(id), false);
});

test('missing or malformed identity never falls back to id, role or request claims', async () => {
  for (const user_id of invalid) {
    const fake = { user_id, id: '1', role: { role_name: 'Administrator' }, permissions: ['*'] };
    for (const check of [requireOutageOwner, requireIndependentReviewer, requireActiveCrewMember, requireCrewLeader]) {
      await assert.rejects(check({}, fake, '1'), { status: 401 });
    }
    await assert.rejects(requireAssignmentMember({}, fake, target, ['Pending']), { status: 401 });
  }
  await assert.rejects(requireOutageOwner({}, undefined, '1'), { status: 401 });
});

test('invalid resource IDs and incomplete status policies fail before a query', async () => {
  for (const field of Object.keys(target)) {
    for (const id of invalid) {
      await assert.rejects(requireAssignmentDiagnosis({}, actor, { ...target, [field]: id }, ['Accepted']),
        { status: 400 });
    }
  }
  for (const statuses of [undefined, null, [], 'Accepted', ['accepted'], ['Accepted', '*'], [null]]) {
    await assert.rejects(requireAssignmentMember({}, actor, target, statuses), { status: 403 });
  }
});

test('database failures propagate to the centralized handler', async () => {
  const failure = new Error('test database error');
  const manager = { findOne: async () => { throw failure; } };
  await assert.rejects(requireOutageOwner(manager, actor, '1'), error => error === failure);
});
