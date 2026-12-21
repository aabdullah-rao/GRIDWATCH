export const historyFields = [
  'fault_category', 'root_cause_category_id', 'diagnosis_details', 'arrived_at',
  'diagnosed_at', 'repair_activity', 'repair_started_at', 'repair_completed_at',
];

export const validateDiagnosis = (data) => {
  const errors = [];

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return ['Request body must be a valid object.'];
  }

  if (
    typeof data.diagnosis_details !== 'string' ||
    !data.diagnosis_details.trim()
  ) {
    errors.push('diagnosis_details is required.');
  }

  if (
    typeof data.fault_category !== 'string' ||
    !data.fault_category.trim()
  ) {
    errors.push('fault_category is required.');
  }

  if (
    data.repair_activity !== undefined &&
    data.repair_activity !== null &&
    typeof data.repair_activity !== 'string'
  ) {
    errors.push('repair_activity must be a string.');
  }

  const dateFields = [
    'arrived_at',
    'diagnosed_at',
    'repair_started_at',
    'repair_completed_at',
  ];

  for (const field of dateFields) {
    if (
      data[field] !== undefined &&
      data[field] !== null &&
      (
        typeof data[field] !== 'string' ||
        Number.isNaN(Date.parse(data[field]))
      )
    ) {
      errors.push(`${field} must be a valid date.`);
    }
  }

  return errors;
};
