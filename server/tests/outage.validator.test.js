
import test from 'node:test';
import assert from 'node:assert/strict';

import { validateOutage } from '../src/modules/outages/validators/outage.validator.js';

test('should accept valid outage data', () => {
  const data = {
    outage_type: 'unplanned',
    description: 'Power interruption in area',
    priority: 'high',
    severity: 'major',
  };

  assert.deepEqual(validateOutage(data), []);
});

test('should reject invalid outage type', () => {
  const data = {
    outage_type: 'emergency',
    description: 'Power interruption',
    priority: 'high',
    severity: 'major',
  };

  assert.ok(
    validateOutage(data).includes(
      'outage_type must be planned or unplanned.'
    )
  );
});

test('should reject missing description', () => {
  const data = {
    outage_type: 'unplanned',
    description: '',
    priority: 'high',
    severity: 'major',
  };

  assert.ok(
    validateOutage(data).includes('description is required.')
  );
});

test('should reject invalid priority', () => {
  const data = {
    outage_type: 'unplanned',
    description: 'Power interruption',
    priority: 'urgent',
    severity: 'major',
  };

  assert.ok(
    validateOutage(data).includes(
      'priority must be low, medium, high, or critical.'
    )
  );
});
