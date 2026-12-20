
import test from 'node:test';
import assert from 'node:assert/strict';

import { prepareStatusChange } from '../src/modules/outages/services/outage-status.service.js';

test('should prepare a valid status change', () => {
  const result = prepareStatusChange(
    'Reported',
    'Under Review',
    1,
    'Initial review started'
  );

  assert.equal(result.success, true);
  assert.equal(result.data.from_status, 'Reported');
  assert.equal(result.data.to_status, 'Under Review');
  assert.equal(result.data.acted_by, 1);
  assert.equal(result.data.reason, 'Initial review started');
  assert.ok(result.data.acted_at);
});

test('should reject an invalid status transition', () => {
  const result = prepareStatusChange(
    'Reported',
    'Closed',
    1
  );

  assert.equal(result.success, false);
  assert.ok(result.errors.length > 0);
  assert.equal(result.data, null);
});

test('should reject missing authenticated user ID', () => {
  const result = prepareStatusChange(
    'Reported',
    'Under Review',
    null
  );

  assert.equal(result.success, false);
  assert.ok(
    result.errors.includes('Authenticated user ID is required.')
  );
});

test('should reject a non-string reason', () => {
  const result = prepareStatusChange(
    'Reported',
    'Under Review',
    1,
    123
  );

  assert.equal(result.success, false);
  assert.ok(result.errors.includes('Reason must be a string.'));
});

test('should convert an empty reason to null', () => {
  const result = prepareStatusChange(
    'Reported',
    'Under Review',
    1,
    '   '
  );

  assert.equal(result.success, true);
  assert.equal(result.data.reason, null);
});
