export const statuses = {
  active: { label: 'Active', tone: 'green' },
  inactive: { label: 'Inactive', tone: 'yellow' },
  under_maintenance: { label: 'Under Maintenance', tone: 'orange' },
  archived: { label: 'Archived', tone: 'gray' },
};

export const information = [
  { name: 'asset_tag', title: 'Asset Tag', icon: 'barcode', required: true, limit: 60, hint: 'Enter unique asset tag' },
  { name: 'asset_name', title: 'Asset Name', icon: 'tag', required: true, limit: 150, hint: 'Enter asset name' },
  { name: 'asset_type_id', title: 'Asset Type', icon: 'Assets', required: true, lookup: true },
  { name: 'service_area_id', title: 'Service Area', icon: 'Service Areas', required: true, lookup: true },
  { name: 'zone_id', title: 'Zone', icon: 'Assets', required: true, lookup: true },
  { name: 'feeder_id', title: 'Feeder', icon: 'bolt', lookup: true },
  { name: 'location_description', title: 'Location Description', icon: 'document', required: true,
    multiline: true, limit: 250, hint: 'Enter the asset location and brief description' },
];

export const technical = [
  { name: 'installation_date', title: 'Installation Date', icon: 'calendar', type: 'date' },
  { name: 'rated_capacity', title: 'Rated Capacity', icon: 'gauge', decimal: true, hint: 'Enter rated capacity (optional)' },
  { name: 'rating_unit', title: 'Rating Unit', icon: 'Assets', limit: 20, hint: 'Enter rating unit (e.g., kVA, MW)' },
  { name: 'condition_score', title: 'Condition Score', icon: 'Reports', decimal: true, hint: 'Enter score (0 to 100)' },
  { name: 'condition_label', title: 'Condition Label', icon: 'tag', limit: 30, hint: 'Enter condition label (optional)' },
  { name: 'notes', title: 'Notes', icon: 'document', multiline: true, hint: 'Enter additional technical notes (optional)' },
];

// UI options use string IDs throughout. Service area only narrows the zone choices.
export function choices(lookups, values) {
  return {
    asset_type_id: lookups.types,
    service_area_id: lookups.areas,
    zone_id: values.service_area_id
      ? lookups.zones?.filter(zone => zone.service_area_id === values.service_area_id) : null,
    feeder_id: values.zone_id
      ? lookups.feeders?.filter(feeder => feeder.zone_id === values.zone_id) : null,
  };
}

export function changeSelection(values, name, value) {
  const next = { ...values, [name]: value };
  if (name === 'service_area_id') next.zone_id = '';
  if (name === 'service_area_id' || name === 'zone_id') next.feeder_id = '';
  return next;
}

function decimalError(value, score) {
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) {
    return 'Enter a nonnegative number with up to two decimal places.';
  }
  const [whole, fraction = ''] = value.split('.');
  const digits = whole.replace(/^0+/, '');
  if (score && (digits.length > 3 || Number(digits) > 100 ||
      (digits === '100' && /[1-9]/.test(fraction)))) return 'Enter a score from 0 to 100.';
  if (!score && digits.length > 10) return 'Capacity cannot exceed 9999999999.99.';
}

export function validateAsset(values, options, badDate) {
  const errors = {};
  for (const field of [...information, ...technical]) {
    const { name, title, required, lookup, limit, decimal } = field;
    const value = (values[name] ?? '').trim();
    if (lookup && value && !options[name]?.some(item => item.id === value)) {
      errors[name] = 'Select an available ' + title.toLowerCase() + '.';
      continue;
    }
    if (required && !value) errors[name] = title + ' is required.';
    else if (limit && [...(values[name] ?? '')].length > limit) errors[name] = 'Use at most ' + limit + ' characters.';
    else if (decimal && value) {
      const error = decimalError(value, name === 'condition_score');
      if (error) errors[name] = error;
    }
  }
  if (badDate) errors.installation_date = 'Enter a valid installation date.';
  return errors;
}
