export const columns = {
  outage_reference: 'Outage Reference', outage_type: 'Type', priority: 'Priority',
  severity: 'Severity', current_status: 'Status', created_at: 'Created At',
};

export const types = ['planned', 'unplanned'];
export const priorities = ['low', 'medium', 'high', 'critical'];
export const severities = ['minor', 'moderate', 'major', 'critical'];
export const statuses = [
  'New', 'Reported', 'Under Review', 'Classified', 'Awaiting Crew', 'Crew Assigned',
  'Response In Progress', 'Repair In Progress', 'Pending Restoration Approval',
  'Restored', 'Closed', 'Cancelled',
];

export const label = value => value[0].toUpperCase() + value.slice(1);

export const fields = [
  { name: 'outage_type', title: 'Outage Type', options: types, placeholder: 'Select type' },
  { name: 'priority', title: 'Priority', options: priorities, placeholder: 'Select priority' },
  { name: 'severity', title: 'Severity', options: severities, placeholder: 'Select severity' },
  { name: 'description', title: 'Description', type: 'textarea' },
  { name: 'planned_start_at', title: 'Planned Start', type: 'datetime-local' },
  { name: 'estimated_restoration_at', title: 'Estimated Restoration', type: 'datetime-local' },
];
export const customerFields = [
  { name: 'customer_name', title: 'Customer Name', type: 'text', limit: 120 },
  { name: 'customer_phone', title: 'Customer Phone', type: 'tel', limit: 30 },
  { name: 'customer_email', title: 'Customer Email', type: 'email', limit: 254 },
];

// The browser supplies local wall time. Reject dates normalized across a DST gap.
function localTimestamp(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const wallTime = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return wallTime.toISOString().slice(0, 16) === value.slice(0, 16) ? date.toISOString() : null;
}

export function prepareRegistration(form) {
  const data = {};
  const errors = {};
  for (const { name, title, options, limit, type } of [...fields, ...customerFields]) {
    const input = form.elements.namedItem(name);
    const value = input.value.trim();
    data[name] = value || null;
    if (options && !options.includes(value)) errors[name] = 'Select a valid ' + title.toLowerCase() + '.';
    if (name === 'description' && !value) errors[name] = 'Enter an outage description.';
    if (type === 'email' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      errors[name] = 'Enter a valid customer email address.';
    }
    if (limit && [...value].length > limit) errors[name] = 'Use at most ' + limit + ' characters.';
    if (type === 'datetime-local') {
      data[name] = value ? localTimestamp(value) : null;
      if (input.validity.badInput || (value && !data[name])) errors[name] = 'Enter a valid local date and time.';
    }
  }
  return { data, errors };
}
