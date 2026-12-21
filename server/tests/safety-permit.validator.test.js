import test from 'node:test';
import assert from 'node:assert/strict';

import { validateSafetyPermitTransition } from '../src/modules/outages/validators/safety-permit.validator.js';

test('Draft can move to Submitted', () => {
  assert.deepEqual(validateSafetyPermitTransition('Draft', 'Submitted'), []);
});

test('Submitted can move to Approved', () => {
  assert.deepEqual(validateSafetyPermitTransition('Submitted', 'Approved'), []);
});

test('Submitted can move to Rejected with a nonblank reason', () => {
  assert.deepEqual(validateSafetyPermitTransition('Submitted', 'Rejected', ' Missing details '), []);
});

test('Approved to Active passes the status check only', () => {
  assert.deepEqual(validateSafetyPermitTransition('Approved', 'Active'), []);
});

test('Active can move to Closed', () => {
  assert.deepEqual(validateSafetyPermitTransition('Active', 'Closed'), []);
});

test('rejects missing or unknown statuses in either position', () => {
  for (const status of [undefined, null, '', 'Unknown', 'Expired', 'constructor', ['Draft']]) {
    assert.equal(validateSafetyPermitTransition(status, 'Submitted').length, 1);
    assert.equal(validateSafetyPermitTransition('Draft', status).length, 1);
  }
});

test('cannot skip submission, approval or activation', () => {
  assert.equal(validateSafetyPermitTransition('Draft', 'Approved').length, 1);
  assert.equal(validateSafetyPermitTransition('Submitted', 'Active').length, 1);
  assert.equal(validateSafetyPermitTransition('Approved', 'Closed').length, 1);
});

test('rejects backwards moves, reopening and resubmission', () => {
  assert.equal(validateSafetyPermitTransition('Approved', 'Submitted').length, 1);
  assert.equal(validateSafetyPermitTransition('Closed', 'Active').length, 1);
  assert.equal(validateSafetyPermitTransition('Rejected', 'Submitted').length, 1);
});

test('rejects repeated statuses', () => {
  for (const status of ['Draft', 'Submitted', 'Approved', 'Rejected', 'Active', 'Closed', 'Cancelled']) {
    assert.equal(validateSafetyPermitTransition(status, status, 'Review incomplete').length, 1);
  }
});

test('cancellation rules are pending', () => {
  for (const status of ['Draft', 'Submitted', 'Approved']) {
    assert.equal(validateSafetyPermitTransition(status, 'Cancelled').length, 1);
  }
  assert.equal(validateSafetyPermitTransition('Cancelled', 'Draft').length, 1);
});

test('rejects missing, empty or whitespace-only rejection reasons', () => {
  for (const reason of [undefined, null, '', '  \t\n']) {
    assert.equal(validateSafetyPermitTransition('Submitted', 'Rejected', reason).length, 1);
  }
});

test('rejects non-string rejection reasons', () => {
  for (const reason of [42, true, {}, ['Missing details']]) {
    assert.equal(validateSafetyPermitTransition('Submitted', 'Rejected', reason).length, 1);
  }
});
