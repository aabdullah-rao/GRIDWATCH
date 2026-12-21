
import test from 'node:test';
import assert from 'node:assert/strict';

import { prepareDiagnosisData } from '../src/modules/outages/services/diagnosis.service.js';

test('should prepare valid diagnosis data', () => {
  const result = prepareDiagnosisData(
    {
      outage_id: 10,
      fault_category: 'Electrical Fault',
      diagnosis_details: ' Transformer overheating detected ',
      repair_activity: ' Inspection completed ',
    },
    2
  );

  assert.equal(result.success, true);
  assert.equal(result.data.outage_id, 10);
  assert.equal(result.data.recorded_by, 2);
  assert.equal(result.data.fault_category, 'Electrical Fault');
  assert.equal(
    result.data.diagnosis_details,
    'Transformer overheating detected'
  );
  assert.equal(result.data.repair_activity, 'Inspection completed');
});

test('should reject missing outage ID', () => {
  const result = prepareDiagnosisData(
    {
      fault_category: 'Electrical Fault',
      diagnosis_details: 'Transformer issue',
    },
    2
  );

  assert.equal(result.success, false);
  assert.ok(result.errors.includes('outage_id is required.'));
});

test('should reject missing authenticated user ID', () => {
  const result = prepareDiagnosisData(
    {
      outage_id: 10,
      fault_category: 'Electrical Fault',
      diagnosis_details: 'Transformer issue',
    },
    null
  );

  assert.equal(result.success, false);
  assert.ok(
    result.errors.includes('Authenticated user ID is required.')
  );
});

test('should reject invalid diagnosis data', () => {
  const result = prepareDiagnosisData(
    {
      outage_id: 10,
      fault_category: '',
      diagnosis_details: '',
    },
    2
  );

  assert.equal(result.success, false);
  assert.ok(result.errors.length > 0);
  assert.equal(result.data, null);
});

test('should set optional diagnosis fields to null when omitted', () => {
  const result = prepareDiagnosisData(
    {
      outage_id: 10,
      fault_category: 'Electrical Fault',
      diagnosis_details: 'Transformer issue',
    },
    2
  );

  assert.equal(result.success, true);
  assert.equal(result.data.crew_assignment_id, null);
  assert.equal(result.data.root_cause_category_id, null);
  assert.equal(result.data.repair_activity, null);
  assert.equal(result.data.arrived_at, null);
  assert.equal(result.data.repair_started_at, null);
  assert.equal(result.data.repair_completed_at, null);
  assert.ok(result.data.diagnosed_at);
});
