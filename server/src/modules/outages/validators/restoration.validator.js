import { validateStatusTransition } from './outage-status.validator.js';

function validActor(id) {
  if (Number.isSafeInteger(id)) return id > 0;
  return typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id) &&
    BigInt(id) <= 9223372036854775807n;
}

// Use the stored status and authenticated actor, never request-body claims.
function checkStep(status, target, actorId) {
  if (!validActor(actorId)) return ['A verified actor ID is required.'];
  if (typeof status !== 'string' || Object.hasOwn(Object.prototype, status)) {
    return ['Invalid outage status.'];
  }
  return validateStatusTransition(status, target);
}

export function validateRestorationSubmission(status, actorId, assignmentStatus) {
  const errors = checkStep(status, 'Pending Restoration Approval', actorId);
  if (assignmentStatus !== 'Accepted') errors.push('An accepted assignment is required.');
  return errors;
}

export function validateRestorationApproval(status, actorId, submittedBy) {
  const errors = checkStep(status, 'Restored', actorId);
  if (!validActor(submittedBy)) {
    errors.push('The pending submission must identify its submitter.');
  } else if (validActor(actorId) && String(actorId) === String(submittedBy)) {
    errors.push('You cannot approve your own restoration request.');
  }
  return errors;
}

export function validateRestorationRejection(status, actorId, reason) {
  // Response In Progress can also lead to repair, but it is not a rejection.
  if (status !== 'Pending Restoration Approval') return ['No pending restoration to reject.'];
  const errors = checkStep(status, 'Repair In Progress', actorId);
  if (typeof reason !== 'string' || !reason.trim()) errors.push('A rejection reason is required.');
  return errors;
}

export function validateOutageClosure(status, actorId) {
  return checkStep(status, 'Closed', actorId);
}

// Check a supplied physical event time independently of the workflow action time.
export function validateActualRestorationTime(value) {
  const format = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
  if (typeof value !== 'string' || !format.test(value) || !Number.isFinite(Date.parse(value))) {
    return ['Supply an actual restoration timestamp with a timezone.'];
  }
  const date = value.slice(0, 10);
  if (!new Date(date + 'T00:00:00Z').toISOString().startsWith(date)) {
    return ['Invalid restoration calendar date.'];
  }
  return [];
}
