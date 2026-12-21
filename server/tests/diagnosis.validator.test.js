
import test from 'node:test';
import assert from 'node:assert/strict';

import { validateDiagnosis } from '../src/modules/outages/validators/diagnosis.validator.js';

test('should accept valid diagnosis data', () => {
  const data = {
    diagnosis_details: 'Transformer overheating detected',
    fault_category: 'Electrical Fault',
    repair_activity: 'Inspection completed',
  };

  assert.deepEqual(validateDiagnosis(data), []);
});

test('should reject missing diagnosis details', () => {
  const errors = validateDiagnosis({
    diagnosis_details: '',
    fault_category: 'Electrical Fault',
  });

  assert.ok(
    errors.includes('diagnosis_details is required.')
  );
});

test('should reject missing fault category', () => {
  const errors = validateDiagnosis({
    diagnosis_details: 'Transformer issue',
    fault_category: '',
  });

  assert.ok(
    errors.includes('fault_category is required.')
  );
});

test('should reject invalid arrival date', () => {
  const errors = validateDiagnosis({
    diagnosis_details: 'Transformer issue',
    fault_category: 'Electrical Fault',
    arrived_at: 'invalid-date',
  });

  assert.ok(
    errors.includes('arrived_at must be a valid date.')
  );
});

test('should reject non-string repair activity', () => {
  const errors = validateDiagnosis({
    diagnosis_details: 'Transformer issue',
    fault_category: 'Electrical Fault',
    repair_activity: 123,
  });

  assert.ok(
    errors.includes('repair_activity must be a string.')
  );
});
