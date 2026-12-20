
import test from 'node:test';
import assert from 'node:assert/strict';

import { prepareOutageData } from '../src/modules/outages/services/outage.service.js';

test('should prepare valid outage data', () => {
  const data = {
    outage_type: 'unplanned',
    description: ' Power interruption in area ',
    priority: 'high',
    severity: 'major',
    customer_name: ' Test Customer ',
  };

  const result = prepareOutageData(data, 1);

  assert.equal(result.success, true);
  assert.equal(result.data.description, 'Power interruption in area');
  assert.equal(result.data.customer_name, 'Test Customer');
  assert.equal(result.data.reported_by, 1);
});

test('should reject invalid outage data', () => {
  const data = {
    outage_type: 'invalid',
    description: '',
    priority: 'high',
    severity: 'major',
  };

  const result = prepareOutageData(data, 1);

  assert.equal(result.success, false);
  assert.ok(result.errors.length > 0);
  assert.equal(result.data, null);
});

test('should reject missing reporter ID', () => {
  const data = {
    outage_type: 'unplanned',
    description: 'Power interruption',
    priority: 'high',
    severity: 'major',
  };

  const result = prepareOutageData(data, null);

  assert.equal(result.success, false);
  assert.ok(
    result.errors.includes('Authenticated reporter ID is required.')
  );
  assert.equal(result.data, null);
});

test('should set optional customer fields to null when omitted', () => {
  const data = {
    outage_type: 'planned',
    description: 'Scheduled maintenance',
    priority: 'medium',
    severity: 'minor',
  };

  const result = prepareOutageData(data, 2);

  assert.equal(result.success, true);
  assert.equal(result.data.customer_name, null);
  assert.equal(result.data.customer_phone, null);
  assert.equal(result.data.customer_email, null);
});
