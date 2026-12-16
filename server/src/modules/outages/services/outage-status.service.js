
import { validateStatusTransition } from '../validators/outage-status.validator.js';

export const prepareStatusChange = (
  currentStatus,
  nextStatus,
  actedBy,
  reason = null
) => {
  const errors = validateStatusTransition(
    currentStatus,
    nextStatus
  );

  if (actedBy === undefined || actedBy === null) {
    errors.push('Authenticated user ID is required.');
  }

  if (
    reason !== null &&
    typeof reason !== 'string'
  ) {
    errors.push('Reason must be a string.');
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
      from_status: currentStatus,
      to_status: nextStatus,
      acted_by: actedBy,
      reason: reason?.trim() || null,
      acted_at: new Date().toISOString(),
    },
  };
};
