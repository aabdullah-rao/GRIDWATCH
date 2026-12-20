
import test from 'node:test';
import assert from 'node:assert/strict';

import { validateCrewAssignment } from '../src/modules/outages/validators/crew-assignment.validator.js';

test('should accept Pending assignment', () => {
  assert.deepEqual(
    validateCrewAssignment({ status: 'Pending' }),
    []
  );
});

test('should accept Accepted assignment', () => {
  assert.deepEqual(
    validateCrewAssignment({ status: 'Accepted' }),
    []
  );
});

test('should reject assignment without rejection reason', () => {
  const errors = validateCrewAssignment({
    status: 'Rejected',
  });

  assert.ok(
    errors.includes(
      'rejection_reason is required when rejecting an assignment.'
    )
  );
});

test('should accept Rejected assignment with reason', () => {
  assert.deepEqual(
    validateCrewAssignment({
      status: 'Rejected',
      rejection_reason: 'Crew unavailable',
    }),
    []
  );
});

test('should reject invalid assignment status', () => {
  const errors = validateCrewAssignment({
    status: 'Invalid',
  });

  assert.ok(
    errors[0].includes('status must be Pending')
  );
});
