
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
