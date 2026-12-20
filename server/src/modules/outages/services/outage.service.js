
import { validateOutage } from '../validators/outage.validator.js';

export const prepareOutageData = (data, reportedBy) => {
  const errors = validateOutage(data);

  if (reportedBy === undefined || reportedBy === null) {
    errors.push('Authenticated reporter ID is required.');
  }

  if (errors.length > 0) {
    return {
      success: false,
      errors,
      data: null,
    };
  }

  const preparedData = {
    outage_type: data.outage_type,
    description: data.description.trim(),
    priority: data.priority,
    severity: data.severity,
    reported_by: reportedBy,

    customer_name: data.customer_name?.trim() || null,
    customer_phone: data.customer_phone?.trim() || null,
    customer_email: data.customer_email?.trim() || null,

    planned_start_at: data.planned_start_at || null,
    estimated_restoration_at:
      data.estimated_restoration_at || null,
  };

  return {
    success: true,
    errors: [],
    data: preparedData,
  };
};
