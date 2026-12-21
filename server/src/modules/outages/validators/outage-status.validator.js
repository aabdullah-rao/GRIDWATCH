
const allowedTransitions = {
  New: ['Reported'],

  Reported: ['Under Review'],

  'Under Review': [
    'Classified',
    'Cancelled',
  ],

  Classified: ['Awaiting Crew'],

  'Awaiting Crew': ['Crew Assigned'],

  'Crew Assigned': [
    'Awaiting Crew',
    'Response In Progress',
  ],

  'Response In Progress': ['Repair In Progress'],

  'Repair In Progress': [
    'Pending Restoration Approval',
  ],

  'Pending Restoration Approval': [
    'Repair In Progress',
    'Restored',
  ],

  Restored: ['Closed'],
};

// Include terminal statuses, which only appear as transition targets.
export const outageStatuses = new Set([
  ...Object.keys(allowedTransitions), ...Object.values(allowedTransitions).flat(),
]);

export const validateStatusTransition = (
  currentStatus,
  nextStatus
) => {
  if (typeof currentStatus !== 'string') {
    return ['Invalid current status.'];
  }

  if (!Object.hasOwn(allowedTransitions, currentStatus)) {
    return [`Invalid current status: ${currentStatus}`];
  }

  if (typeof nextStatus !== 'string') {
    return ['Invalid next status.'];
  }

  if (!allowedTransitions[currentStatus].includes(nextStatus)) {
    return [
      `Transition from "${currentStatus}" to "${nextStatus}" is not allowed.`,
    ];
  }

  return [];
};
