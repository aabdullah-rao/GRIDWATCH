
import { validateCrewAssignment } from '../validators/crew-assignment.validator.js';

// The accepting actor is distinct from the original assigner.
export const prepareCrewAcceptance = (currentStatus, actor) => {
  const errors = validateCrewAssignment({ status: 'Accepted' });
  if (currentStatus !== 'Pending') {
    errors.push('Only pending assignments can be accepted.');
  }
  if (actor == null) errors.push('Authenticated user ID is required.');
  if (errors.length) return { success: false, errors, data: null };

  return {
    success: true,
    errors: [],
    data: {
      from_status: currentStatus,
      to_status: 'Accepted',
      acted_by: actor,
      acted_at: new Date().toISOString(),
    },
  };
};

export const prepareCrewRejection = (currentStatus, actor, reason) => {
  const errors = validateCrewAssignment({ status: 'Rejected', rejection_reason: reason });
  if (currentStatus !== 'Pending') {
    errors.push('Only pending assignments can be rejected.');
  }
  if (actor == null) errors.push('Authenticated user ID is required.');
  if (errors.length) return { success: false, errors, data: null };

  return {
    success: true,
    errors: [],
    data: {
      from_status: currentStatus,
      to_status: 'Rejected',
      rejection_reason: reason.trim(),
      acted_by: actor,
      acted_at: new Date().toISOString(),
    },
  };
};

export const prepareCrewAssignment = (
  data,
  assignedBy
) => {
  const errors = validateCrewAssignment(data);

  if (
    assignedBy === undefined ||
    assignedBy === null
  ) {
    errors.push('Authenticated assigner ID is required.');
  }

  if (
    data?.crew_id === undefined ||
    data?.crew_id === null
  ) {
    errors.push('crew_id is required.');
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
      crew_id: data.crew_id,
      status: data.status,
      assigned_by: assignedBy,
      rejection_reason:
        data.rejection_reason?.trim() || null,
    },
  };
};
