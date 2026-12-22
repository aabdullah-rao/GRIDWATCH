export function maintenanceError(error, fallback) {
  const response = error.response;
  if (response?.status === 403 && response.data?.code === 'MAINTENANCE_SCOPE_REQUIRED') {
    return 'No maintenance service areas are assigned to your account. Ask the system administrator to configure WORK_ORDER_SCOPES for your approved areas.';
  }
  return ({
    401: 'Your session has expired. Sign in again.',
    403: 'You do not have permission for this maintenance operation.',
    404: 'The plan or asset is no longer available in your assigned areas.',
  })[response?.status] ?? fallback;
}
