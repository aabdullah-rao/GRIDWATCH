
import test from 'node:test';
import assert from 'node:assert/strict';

import { validateStatusTransition } from '../src/modules/outages/validators/outage-status.validator.js';

test('should allow Reported to Under Review', () => {
  assert.deepEqual(
    validateStatusTransition('Reported', 'Under Review'),
    []
  );
});

test('should reject Reported to Closed', () => {
  const errors = validateStatusTransition('Reported', 'Closed');

  assert.equal(errors.length, 1);
  assert.ok(errors[0].includes('is not allowed.'));
});

test('should allow Crew Assigned to Awaiting Crew after rejection', () => {
  assert.deepEqual(
    validateStatusTransition('Crew Assigned', 'Awaiting Crew'),
    []
  );
});

test('should reject an unknown current status', () => {
  const errors = validateStatusTransition('Unknown', 'Closed');

  assert.ok(errors[0].includes('Invalid current status'));
});

test('rejects inherited property names as statuses', () => {
  for (const name of ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty']) {
    assert.match(validateStatusTransition(name, 'Reported')[0], /Invalid current status/);
    assert.match(validateStatusTransition('New', name)[0], /is not allowed/);
  }
});

test('rejects non-string current statuses without converting them to keys', () => {
  for (const value of [['New'], {}, Object.create(null), 1, true, false, null, undefined]) {
    assert.deepEqual(validateStatusTransition(value, 'Reported'), ['Invalid current status.']);
  }
});

test('rejects non-string next statuses without converting them to text', () => {
  for (const value of [['Reported'], {}, Object.create(null), 1, true, false, null, undefined]) {
    assert.deepEqual(validateStatusTransition('New', value), ['Invalid next status.']);
  }
});

test('allows valid transitions into terminal statuses but blocks reopening', () => {
  assert.deepEqual(validateStatusTransition('New', 'Reported'), []);
  assert.deepEqual(validateStatusTransition('Under Review', 'Cancelled'), []);
  assert.deepEqual(validateStatusTransition('Restored', 'Closed'), []);
  for (const status of ['Closed', 'Cancelled']) {
    assert.equal(validateStatusTransition(status, 'New').length, 1);
  }
});
