
import { validateCrewAssignment } from '../validators/crew-assignment.validator.js';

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
