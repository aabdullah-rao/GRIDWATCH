import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareNotification } from '../src/modules/outages/services/notification.service.js';

test('prepares the documented assignment notification for one supplied recipient', () => {
  assert.deepEqual(prepareNotification('assignment_received', 102, 1001), {
    success: true,
    errors: [],
    data: {
      recipient_user_id: 102,
      notification_type: 'assignment_received',
      title: 'New crew assignment',
      message: 'You have a new outage assignment.',
      related_entity_type: 'outage',
      related_entity_id: 1001,
    },
  });
});

test('preserves large decimal references without rounding', () => {
  const result = prepareNotification('assignment_received', '9007199254740993', '9223372036854775807');
  assert.equal(result.data.recipient_user_id, '9007199254740993');
  assert.equal(result.data.related_entity_id, '9223372036854775807');
});

test('rejects missing, unknown and non-string events', () => {
  for (const event of [undefined, null, '', 'unknown', 'constructor', ['assignment_received'], {}]) {
    assert.deepEqual(prepareNotification(event, 1, 2), {
      success: false, errors: ['Unsupported notification event.'], data: null,
    });
  }
});

const invalidIds = [
  undefined, null, '', ' ', '01', '1.5', '1e3', 0, -1, 1.5, true, {}, [1],
  NaN, Infinity, 2 ** 53, '9223372036854775808',
];

test('rejects missing and invalid recipient references', () => {
  for (const id of invalidIds) {
    const result = prepareNotification('assignment_received', id, 2);
    assert.equal(result.success, false);
    assert.equal(result.data, null);
    assert.equal(result.errors.length, 1);
  }
});

test('rejects missing and invalid outage references', () => {
  for (const id of invalidIds) {
    const result = prepareNotification('assignment_received', 1, id);
    assert.equal(result.success, false);
    assert.equal(result.data, null);
    assert.equal(result.errors.length, 1);
  }
});

test('does not copy sensitive information or accept overrides from extra data', () => {
  const extra = {
    diagnosis_details: 'private findings',
    customer_phone: 'private contact',
    rejection_reason: 'private reason',
    recipient_user_id: 99,
    message: 'untrusted message',
  };
  const result = prepareNotification('assignment_received', 1, 2, extra);
  assert.deepEqual(result, prepareNotification('assignment_received', 1, 2));
});

test('reports all missing inputs without preparing partial data', () => {
  const result = prepareNotification();
  assert.equal(result.success, false);
  assert.equal(result.errors.length, 3);
  assert.equal(result.data, null);
});
