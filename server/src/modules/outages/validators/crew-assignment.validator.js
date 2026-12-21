
export const allowedAssignmentStatuses = [
  'Pending',
  'Accepted',
  'Rejected',
  'Withdrawn',
  'Completed',
];

export const validateCrewAssignment = (data) => {
  const errors = [];

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return ['Request body must be a valid object.'];
  }

  if (!allowedAssignmentStatuses.includes(data.status)) {
    errors.push(
      'status must be Pending, Accepted, Rejected, Withdrawn, or Completed.'
    );
  }

  if (
    data.status === 'Rejected' &&
    (
      typeof data.rejection_reason !== 'string' ||
      !data.rejection_reason.trim()
    )
  ) {
    errors.push('rejection_reason is required when rejecting an assignment.');
  }

  if (
    data.rejection_reason !== undefined &&
    data.rejection_reason !== null &&
    typeof data.rejection_reason !== 'string'
  ) {
    errors.push('rejection_reason must be a string.');
  }

  return errors;
};
