const allowedTransitions = {
  Draft: ['Submitted'],
  Submitted: ['Approved', 'Rejected'],
  Approved: ['Active'],
  Active: ['Closed'],
  Rejected: [],
  Closed: [],
  Cancelled: [],
};

// A valid transition alone never authorizes activation or work.
export const validateSafetyPermitTransition = (currentStatus, nextStatus, rejectionReason) => {
  if (typeof currentStatus !== 'string' || !Object.hasOwn(allowedTransitions, currentStatus)) {
    return ['A valid current permit status is required.'];
  }

  if (typeof nextStatus !== 'string' || !Object.hasOwn(allowedTransitions, nextStatus)) {
    return ['A valid next permit status is required.'];
  }

  if (!allowedTransitions[currentStatus].includes(nextStatus)) {
    return [`Transition from "${currentStatus}" to "${nextStatus}" is not allowed.`];
  }

  if (nextStatus === 'Rejected' && (typeof rejectionReason !== 'string' || !rejectionReason.trim())) {
    return ['A rejection reason is required when rejecting a safety permit.'];
  }

  return [];
};
