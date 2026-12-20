
import { validateDiagnosis } from '../validators/diagnosis.validator.js';

export const prepareDiagnosisData = (data, recordedBy) => {
  const errors = validateDiagnosis(data);

  if (recordedBy === undefined || recordedBy === null) {
    errors.push('Authenticated user ID is required.');
  }

  if (
    data?.outage_id === undefined ||
    data?.outage_id === null
  ) {
    errors.push('outage_id is required.');
  }

  if (errors.length > 0) {
    return {
      success: false,
      errors,
      data: null,
    };
  }

  return {
    success: true,
    errors: [],
    data: {
      outage_id: data.outage_id,
      crew_assignment_id: data.crew_assignment_id ?? null,
      recorded_by: recordedBy,
      fault_category: data.fault_category.trim(),
      root_cause_category_id:
        data.root_cause_category_id ?? null,
      diagnosis_details: data.diagnosis_details.trim(),
      repair_activity: data.repair_activity?.trim() || null,
      arrived_at: data.arrived_at ?? null,
      diagnosed_at: data.diagnosed_at ?? new Date().toISOString(),
      repair_started_at: data.repair_started_at ?? null,
      repair_completed_at: data.repair_completed_at ?? null,
    },
  };
};
