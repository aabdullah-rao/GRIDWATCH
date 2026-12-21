
import test from 'node:test';
import assert from 'node:assert/strict';

import { prepareCrewAssignment } from '../src/modules/outages/services/crew-assignment.service.js';

test('should prepare a valid crew assignment', () => {
  const result = prepareCrewAssignment(
    {
      crew_id: 5,
      status: 'Pending',
    },
    1
  );

  assert.equal(result.success, true);
  assert.equal(result.data.crew_id, 5);
  assert.equal(result.data.status, 'Pending');
  assert.equal(result.data.assigned_by, 1);
  assert.equal(result.data.rejection_reason, null);
});

test('should reject missing crew ID', () => {
  const result = prepareCrewAssignment(
    {
      status: 'Pending',
    },
    1
  );

  assert.equal(result.success, false);
  assert.ok(result.errors.includes('crew_id is required.'));
});

test('should reject missing assigner ID', () => {
  const result = prepareCrewAssignment(
    {
      crew_id: 5,
      status: 'Pending',
    },
    null
  );

  assert.equal(result.success, false);
  assert.ok(
    result.errors.includes('Authenticated assigner ID is required.')
  );
});

test('should reject assignment without rejection reason', () => {
  const result = prepareCrewAssignment(
    {
      crew_id: 5,
      status: 'Rejected',
    },
    1
  );

  assert.equal(result.success, false);
  assert.ok(
    result.errors.includes(
      'rejection_reason is required when rejecting an assignment.'
    )
  );
});

test('should prepare rejected assignment with reason', () => {
  const result = prepareCrewAssignment(
    {
      crew_id: 5,
      status: 'Rejected',
      rejection_reason: ' Crew unavailable ',
    },
    1
  );

  assert.equal(result.success, true);
  assert.equal(result.data.rejection_reason, 'Crew unavailable');
});
