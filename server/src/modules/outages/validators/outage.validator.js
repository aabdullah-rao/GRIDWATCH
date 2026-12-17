const allowedTypes = ['planned', 'unplanned'];

const allowedPriorities = [
  'low',
  'medium',
  'high',
  'critical',
];

const allowedSeverities = [
  'minor',
  'moderate',
  'major',
  'critical',
];

export const validatePrioritySeverity = ({ priority, severity }) => {
  const errors = [];
  if (!allowedPriorities.includes(priority)) {
    errors.push('priority must be low, medium, high, or critical.');
  }
  if (!allowedSeverities.includes(severity)) {
    errors.push('severity must be minor, moderate, major, or critical.');
  }
  return errors;
};

export const validateOutage = (data) => {
  const errors = [];

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return ['Request body must be a valid object.'];
  }

  if (!allowedTypes.includes(data.outage_type)) {
    errors.push('outage_type must be planned or unplanned.');
  }

  if (
    typeof data.description !== 'string' ||
    !data.description.trim()
  ) {
    errors.push('description is required.');
  }

  errors.push(...validatePrioritySeverity(data));

  if (
    data.customer_name !== undefined &&
    data.customer_name !== null &&
    typeof data.customer_name !== 'string'
  ) {
    errors.push('customer_name must be a string.');
  }

  if (
    data.customer_phone !== undefined &&
    data.customer_phone !== null &&
    typeof data.customer_phone !== 'string'
  ) {
    errors.push('customer_phone must be a string.');
  }

  if (
    data.customer_email !== undefined &&
    data.customer_email !== null &&
    (
      typeof data.customer_email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.customer_email)
    )
  ) {
    errors.push('customer_email must be a valid email address.');
  }

  const dateFields = [
    'planned_start_at',
    'estimated_restoration_at',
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
