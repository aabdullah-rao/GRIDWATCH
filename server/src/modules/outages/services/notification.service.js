// Keep large identity values as decimal strings to avoid losing precision.
function isValidReference(id) {
  if (Number.isSafeInteger(id)) return id > 0;
  if (typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id)) return false;
  return BigInt(id) <= 9223372036854775807n;
}

// The backend must resolve the authorized recipient and related outage first.
export const prepareNotification = (event, recipientUserId, outageId) => {
  const errors = [];
  if (event !== 'assignment_received') {
    errors.push('Unsupported notification event.');
  }
  if (!isValidReference(recipientUserId)) {
    errors.push('A valid recipient user ID is required.');
  }
  if (!isValidReference(outageId)) {
    errors.push('A valid related outage ID is required.');
  }
  if (errors.length) return { success: false, errors, data: null };

  return {
    success: true,
    errors,
    data: {
      recipient_user_id: recipientUserId,
      notification_type: event,
      title: 'New crew assignment',
      message: 'You have a new outage assignment.',
      related_entity_type: 'outage',
      related_entity_id: outageId,
    },
  };
};
