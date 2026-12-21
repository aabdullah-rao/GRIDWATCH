export const validateShiftHandoverTransition = (currentStatus, nextStatus) => {
  const statuses = ['Draft', 'Submitted', 'Acknowledged'];
  if (!statuses.includes(currentStatus) || !statuses.includes(nextStatus)) {
    return ['Valid current and next handover statuses are required.'];
  }

  if (currentStatus === 'Draft' && nextStatus === 'Submitted') return [];
  if (currentStatus === 'Submitted' && nextStatus === 'Acknowledged') return [];
  return ['This handover transition is not allowed.'];
};

// Compare BIGINT references exactly, even when supplied as decimal strings.
function parseShiftId(value) {
  if (Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value !== 'string' || !/^(0|-?[1-9]\d{0,18})$/.test(value)) return null;

  const id = BigInt(value);
  if (id < -9223372036854775808n || id > 9223372036854775807n) return null;
  return id;
}

export const validateShiftReferences = (outgoingShiftId, incomingShiftId) => {
  const outgoing = parseShiftId(outgoingShiftId);
  const incoming = parseShiftId(incomingShiftId);
  if (outgoing === null || incoming === null) {
    return ['Valid outgoing and incoming shift IDs are required.'];
  }
  if (outgoing === incoming) {
    return ['Outgoing and incoming shifts must be different.'];
  }
  return [];
};
