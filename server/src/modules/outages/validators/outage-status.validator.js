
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
