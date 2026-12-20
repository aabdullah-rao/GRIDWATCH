// Require an explicit timezone so the server's local clock never affects the result.
function parseTimestamp(value) {
  const format = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
  if (typeof value !== 'string' || !format.test(value)) return NaN;

  // JavaScript can silently roll February 30 into March.
  const date = value.slice(0, 10);
  const midnight = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(midnight.getTime()) || !midnight.toISOString().startsWith(date)) {
    return NaN;
  }

  return Date.parse(value);
}

export function calculateSlaDeadline(startAt, targetMinutes) {
  const errors = [];
  const start = parseTimestamp(startAt);
  if (!Number.isFinite(start)) {
    errors.push('A valid start timestamp with a timezone is required.');
  }
  // Check before conversion so Number.EPSILON * rawMs stays below half a nanosecond.
  const maxSupportedMinutes = 32768;
  if (!Number.isFinite(targetMinutes) || targetMinutes <= 0) {
    errors.push('Target minutes must be a positive finite number.');
  } else if (targetMinutes > maxSupportedMinutes) {
    errors.push(`Target minutes exceed the numeric precision limit of ${maxSupportedMinutes}.`);
  }
  if (errors.length) return { success: false, errors, data: null };

  const rawMs = targetMinutes * 60000;
  const durationMs = Math.round(rawMs);
  // Allow tiny conversion errors like 125.99999999999999 ms, capped at one nanosecond.
  const toleranceMs = Math.min(Number.EPSILON * rawMs, 0.000001);
  if (rawMs < 1 || !Number.isSafeInteger(durationMs) ||
      Math.abs(rawMs - durationMs) > toleranceMs) {
    errors.push('Duration must represent a positive whole number of milliseconds.');
    return { success: false, errors, data: null };
  }

  const deadlineMs = start + durationMs;
  const deadline = new Date(deadlineMs);
  const year = deadline.getUTCFullYear();
  if (!Number.isSafeInteger(deadlineMs) || !Number.isFinite(year) || year > 9999 || year < 0) {
    errors.push('Deadline is outside the supported timestamp range or precision.');
    return { success: false, errors, data: null };
  }

  return { success: true, errors, data: { deadline: deadline.toISOString() } };
}

export function evaluateSlaDeadline(deadlineAt, evaluatedAt) {
  const errors = [];
  const deadline = parseTimestamp(deadlineAt);
  const evaluation = parseTimestamp(evaluatedAt);
  if (!Number.isFinite(deadline)) {
    errors.push('A valid deadline timestamp with a timezone is required.');
  }
  if (!Number.isFinite(evaluation)) {
    errors.push('A valid evaluation timestamp with a timezone is required.');
  }
  if (errors.length) return { success: false, errors, data: null };

  // Equality is on time for this comparison only.
  return { success: true, errors, data: { exceeded: evaluation > deadline } };
}
