import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateRestorationSubmission,
  validateRestorationApproval,
  validateRestorationRejection,
  validateOutageClosure,
  validateActualRestorationTime,
} from '../src/modules/outages/validators/restoration.validator.js';

const repair = 'Repair In Progress';
const pending = 'Pending Restoration Approval';

test('submission accepts the repair stage and an accepted assignment', () => {
  assert.deepEqual(validateRestorationSubmission(repair, 1, 'Accepted'), []);
});

test('submission rejects missing and non-accepted assignments', () => {
  for (const status of [undefined, 'Pending', 'Rejected', 'Withdrawn', 'Completed']) {
    assert.ok(validateRestorationSubmission(repair, 1, status).length);
  }
});

test('submission cannot skip repair or repeat a pending request', () => {
  for (const status of ['Response In Progress', pending, 'Restored', 'Closed']) {
    assert.ok(validateRestorationSubmission(status, 1, 'Accepted').length);
  }
});

test('approval requires a pending request and a distinct actor', () => {
  assert.deepEqual(validateRestorationApproval(pending, 2, 1), []);
  assert.ok(validateRestorationApproval(repair, 2, 1).length);
  assert.ok(validateRestorationApproval('Restored', 2, 1).length);
});

test('self-approval fails across numeric and string representations', () => {
  assert.ok(validateRestorationApproval(pending, 1, 1).length);
  assert.ok(validateRestorationApproval(pending, '1', 1).length);
  assert.ok(validateRestorationApproval(pending, 1, '01').length);
});

test('approval rejects missing or unreliable submitter IDs', () => {
  for (const id of [null, undefined, '', {}, 2 ** 53, '9223372036854775808']) {
    assert.ok(validateRestorationApproval(pending, 2, id).length);
  }
});

test('distinct large submitter and reviewer IDs retain precision', () => {
  assert.deepEqual(validateRestorationApproval(pending, '9007199254740992', '9007199254740993'), []);
});

test('every restoration operation rejects missing or malformed actors', () => {
  for (const id of [undefined, null, 0, -1, 1.5, ' ', { id: 1 }, 2 ** 53]) {
    assert.ok(validateRestorationSubmission(repair, id, 'Accepted').length);
    assert.ok(validateRestorationApproval(pending, id, 1).length);
    assert.ok(validateRestorationRejection(pending, id, 'Incomplete').length);
    assert.ok(validateOutageClosure('Restored', id).length);
  }
});

test('only a pending restoration may be returned for repair', () => {
  assert.deepEqual(validateRestorationRejection(pending, 2, 'Missing information'), []);
  for (const status of ['Response In Progress', repair, 'Restored', 'Cancelled']) {
    assert.ok(validateRestorationRejection(status, 2, 'Incomplete').length);
  }
});

test('rejection requires a nonblank string reason', () => {
  for (const reason of [undefined, null, '', ' \t ', 1, true, ['reason']]) {
    assert.ok(validateRestorationRejection(pending, 2, reason).length);
  }
});

test('closure checks the restored stage separately from approval', () => {
  assert.deepEqual(validateOutageClosure('Restored', 2), []);
  for (const status of [pending, repair, 'Closed', 'Cancelled']) {
    assert.ok(validateOutageClosure(status, 2).length);
  }
});

test('missing, inherited and malformed statuses fail safely', () => {
  for (const status of [undefined, 'constructor', '__proto__', 'Unknown', ['Restored']]) {
    assert.ok(validateOutageClosure(status, 2).length);
  }
});

test('physical restoration timestamps accept UTC and explicit offsets', () => {
  assert.deepEqual(validateActualRestorationTime('2024-02-29T14:15:00+05:00'), []);
  assert.deepEqual(validateActualRestorationTime('2024-02-29T09:15:00.000Z'), []);
});

test('invalid or absent event times fail without a clock or approval fallback', () => {
  for (const value of [undefined, null, 0, '', 'invalid', '2026-02-29T10:00Z',
    '2026-01-01T10:00', '2026-01-01T24:00Z', { restoration_approved_at: '2026-01-01T10:00Z' }]) {
    assert.ok(validateActualRestorationTime(value).length);
  }
});
