import { validateLookup } from './infrastructure-lookup.validator.js';
import { lookups } from '../services/infrastructure-lookup.service.js';
import { isValidId } from '../utils/id.js';

const states = ['active', 'inactive', 'under_maintenance'];
const required = ['asset_tag', 'asset_name', 'asset_type_id', 'zone_id', 'location_description'];
const limits = { asset_tag: 60, asset_name: 150, location_description: 250,
  rating_unit: 20, condition_label: 30, notes: 16000 };
const optional = ['feeder_id', 'rating_unit', 'condition_label', 'notes', 'installation_date',
  'rated_capacity', 'condition_score'];

export function fail(status = 400) {
  throw Object.assign(new Error('Asset request failed.'), { status });
}

export function assetId(id) {
  if (!isValidId(id)) fail();
  return id;
}

export function filters({ status, ...query }) {
  if (status !== undefined && ![...states, 'archived'].includes(status)) fail();
  return { ...validateLookup(query, Object.keys(lookups.assets.filters)), status };
}

function valueFor(key, raw) {
  if (raw === null && optional.includes(key)) return null;
  if (['zone_id', 'asset_type_id', 'feeder_id'].includes(key)) return assetId(raw);
  if (key === 'asset_status' && states.includes(raw)) return raw;
  if (typeof raw !== 'string' || !raw.isWellFormed() || raw.includes('\0')) fail();
  const value = raw.trim();
  if (Object.hasOwn(limits, key)) {
    if ((!value && required.includes(key)) || [...value].length > limits[key]) fail();
    return value || null;
  }
  if (key === 'installation_date') {
    if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(value) || !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString().slice(0, 10) !== value) fail();
    return value;
  }
  if (key === 'condition_score' || key === 'rated_capacity') {
    if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value) ||
        value.split('.')[0].replace(/^0+/, '').length > 10 ||
        (key === 'condition_score' && Number(value) > 100)) fail();
    return value;
  }
  fail();
}

export function validateAsset(body, operation) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail();
  const { revision, ...fields } = body;
  if (operation === 'create') {
    if (revision !== undefined || required.some(key => !Object.hasOwn(fields, key))) fail();
  } else if (typeof revision !== 'string' || !/^\d{1,10}$/.test(revision)) fail();
  const entries = Object.entries(fields);
  if ((operation === 'archive') !== (entries.length === 0)) fail();
  return { revision, values: Object.fromEntries(entries.map(([key, value]) => [key, valueFor(key, value)])) };
}
