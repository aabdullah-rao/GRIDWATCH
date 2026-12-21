import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateShiftHandoverTransition,
  validateShiftReferences,
} from '../src/modules/outages/validators/shift-handover.validator.js';

test('handover allows Draft to Submitted', () => {
  assert.deepEqual(validateShiftHandoverTransition('Draft', 'Submitted'), []);
});

test('handover allows Submitted to Acknowledged', () => {
  assert.deepEqual(validateShiftHandoverTransition('Submitted', 'Acknowledged'), []);
});

test('handover cannot skip submission or move backwards', () => {
  assert.equal(validateShiftHandoverTransition('Draft', 'Acknowledged').length, 1);
  assert.equal(validateShiftHandoverTransition('Submitted', 'Draft').length, 1);
  assert.equal(validateShiftHandoverTransition('Acknowledged', 'Submitted').length, 1);
  assert.equal(validateShiftHandoverTransition('Acknowledged', 'Draft').length, 1);
});

test('handover cannot repeat a status', () => {
  for (const status of ['Draft', 'Submitted', 'Acknowledged']) {
    assert.equal(validateShiftHandoverTransition(status, status).length, 1);
  }
});

test('both handover statuses must be recognized strings', () => {
  for (const status of [undefined, null, '', 'draft', 'Approved', 1, true, {}, ['Draft']]) {
    assert.equal(validateShiftHandoverTransition(status, 'Submitted').length, 1);
    assert.equal(validateShiftHandoverTransition('Draft', status).length, 1);
  }
});

test('inherited property names are not handover statuses', () => {
  for (const key of ['constructor', '__proto__', 'toString']) {
    assert.equal(validateShiftHandoverTransition(key, 'Submitted').length, 1);
    assert.equal(validateShiftHandoverTransition('Draft', key).length, 1);
  }
});

test('distinct shift references pass the input check', () => {
  assert.deepEqual(validateShiftReferences(1, 2), []);
  assert.deepEqual(validateShiftReferences('1', 2), []);
});

test('the same shift cannot hand over to itself', () => {
  assert.equal(validateShiftReferences(1, 1).length, 1);
  assert.equal(validateShiftReferences(1, '1').length, 1);
});

test('both shift references are required', () => {
  for (const missing of [undefined, null, '', '  ']) {
    assert.equal(validateShiftReferences(missing, 2).length, 1);
    assert.equal(validateShiftReferences(1, missing).length, 1);
  }
});

test('rejects malformed or unsafe shift references', () => {
  for (const id of [true, {}, [3], 1.5, NaN, Infinity, 2 ** 53, '03', '3.5', '3e2', 'abc']) {
    assert.equal(validateShiftReferences(id, 2).length, 1);
    assert.equal(validateShiftReferences(1, id).length, 1);
  }
});

test('large shift IDs retain precision and must fit signed BIGINT', () => {
  assert.deepEqual(validateShiftReferences('9007199254740992', '9007199254740993'), []);
  assert.deepEqual(validateShiftReferences('-9223372036854775808', '9223372036854775807'), []);
  assert.equal(validateShiftReferences('9223372036854775808', 1).length, 1);
  assert.equal(validateShiftReferences(1, '-9223372036854775809').length, 1);
});
