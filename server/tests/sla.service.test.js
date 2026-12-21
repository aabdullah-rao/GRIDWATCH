import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateSlaDeadline,
  evaluateSlaDeadline,
} from '../src/modules/outages/services/sla.service.js';

// Fictional test durations only.
const start = '2026-05-01T10:00:00Z';

test('adds elapsed minutes and returns a UTC deadline', () => {
  assert.deepEqual(calculateSlaDeadline(start, 15), {
    success: true, errors: [], data: { deadline: '2026-05-01T10:15:00.000Z' },
  });
});

test('crosses midnight into leap day', () => {
  const result = calculateSlaDeadline('2024-02-28T23:50Z', 20);
  assert.equal(result.data.deadline, '2024-02-29T00:10:00.000Z');
});

test('crosses multiple dates and a year boundary', () => {
  const result = calculateSlaDeadline('2026-12-31T10:00Z', 2880);
  assert.equal(result.data.deadline, '2027-01-02T10:00:00.000Z');
});

test('equivalent offsets produce the same deadline and compare equally', () => {
  const local = '2026-05-01T15:00:00+05:00';
  assert.deepEqual(calculateSlaDeadline(local, 1.5), calculateSlaDeadline(start, 1.5));
  assert.equal(evaluateSlaDeadline(start, local).data.exceeded, false);
});

test('one millisecond before the deadline is on time', () => {
  assert.equal(evaluateSlaDeadline(start, '2026-05-01T09:59:59.999Z').data.exceeded, false);
});

test('exactly at the calculated deadline is on time', () => {
  const { deadline } = calculateSlaDeadline(start, 15).data;
  assert.equal(evaluateSlaDeadline(deadline, deadline).data.exceeded, false);
});

test('one millisecond after the deadline exceeds it', () => {
  assert.equal(evaluateSlaDeadline(start, '2026-05-01T10:00:00.001Z').data.exceeded, true);
});

test('all timestamp arguments reject missing, ambiguous and invalid values', () => {
  for (const value of [
    undefined, null, 0, '', 'invalid', '05/01/2026', '2026-05-01T10:00',
    '2026-02-29T10:00Z', '2026-05-01T24:00Z', '2026-05-01T10:00+25:00',
  ]) {
    assert.equal(calculateSlaDeadline(value, 15).success, false);
    assert.equal(evaluateSlaDeadline(value, start).success, false);
    assert.equal(evaluateSlaDeadline(start, value).success, false);
  }
});

test('rejects invalid durations without coercion', () => {
  for (const minutes of [undefined, null, 0, -1, '15', true, NaN, Infinity, -Infinity]) {
    const result = calculateSlaDeadline(start, minutes);
    assert.equal(result.success, false);
    assert.equal(result.data, null);
    assert.ok(result.errors.length);
  }
});

test('rejects overflow and durations below timestamp precision', () => {
  for (const minutes of [Number.MAX_VALUE, 1e12, Number.MIN_VALUE]) {
    assert.equal(calculateSlaDeadline(start, minutes).success, false);
  }
  assert.equal(calculateSlaDeadline('9999-12-31T23:59Z', 1).success, false);
});

const epoch = '1970-01-01T00:00:00Z';

test('corrects the floating-point error in 0.0021 minutes to exactly 126 ms', () => {
  assert.equal(calculateSlaDeadline(epoch, 0.0021).data.deadline, '1970-01-01T00:00:00.126Z');
});

test('rejects 1.5 ms instead of truncating it', () => {
  assert.equal(calculateSlaDeadline(epoch, 1.5 / 60000).success, false);
});

test('accepts exactly one millisecond', () => {
  assert.equal(calculateSlaDeadline(start, 1 / 60000).data.deadline, '2026-05-01T10:00:00.001Z');
});

test('rejects durations just below one millisecond', () => {
  assert.equal(calculateSlaDeadline(start, 0.999999 / 60000).success, false);
});

test('rejects genuine fractions even when adding the start would hide them', () => {
  for (const ms of [125.99999, 126.00001, 100000000000000.25]) {
    assert.equal(calculateSlaDeadline(start, ms / 60000).success, false);
  }
});

test('rejects unsafe millisecond counts and deadlines beyond year 9999', () => {
  assert.equal(calculateSlaDeadline(epoch, 2 ** 53 / 60000).success, false);
  assert.equal(calculateSlaDeadline('9999-12-31T23:59:59.999Z', 1 / 60000).success, false);
});

test('whole minutes preserve the starting milliseconds', () => {
  const result = calculateSlaDeadline('2026-05-01T10:00:00.123Z', 2);
  assert.equal(result.data.deadline, '2026-05-01T10:02:00.123Z');
});

test('accepts fractional minutes representing whole milliseconds', () => {
  assert.equal(calculateSlaDeadline(start, 1.5).data.deadline, '2026-05-01T10:01:30.000Z');
});

test('rejects a large duration whose fractional milliseconds disappear during conversion', () => {
  const minutes = 3000000000 + 91 / 4096;
  assert.equal(calculateSlaDeadline(epoch, minutes).success, false);
});

test('accepts the technical limit of 32768 minutes', () => {
  const result = calculateSlaDeadline(epoch, 32768);
  assert.equal(result.data.deadline, '1970-01-23T18:08:00.000Z');
});

test('rejects one millisecond above the technical limit', () => {
  assert.equal(calculateSlaDeadline(epoch, 32768 + 1 / 60000).success, false);
});

test('distinguishes whole and fractional milliseconds near the limit', () => {
  const result = calculateSlaDeadline(epoch, 32768 - 1 / 60000);
  assert.equal(result.data.deadline, '1970-01-23T18:07:59.999Z');
  assert.equal(calculateSlaDeadline(epoch, 32768 - 0.5 / 60000).success, false);
});
