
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
  const allowedStatuses = allowedTransitions[currentStatus];

  if (!allowedStatuses) {
    return [`Invalid current status: ${currentStatus}`];
  }

  if (!allowedStatuses.includes(nextStatus)) {
    return [
      `Transition from "${currentStatus}" to "${nextStatus}" is not allowed.`,
    ];
  }

  return [];
};
