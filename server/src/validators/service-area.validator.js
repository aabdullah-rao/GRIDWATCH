function invalid(message) {
  throw Object.assign(new Error(message), { statusCode: 400 });
}

export function validateId(id) {
  if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
    invalid('Invalid service area ID.');
  }
  return id;
}

function cleanText(value, field) {
  if (typeof value !== 'string' || value.includes('\0')) {
    invalid(field + ' must be a valid string.');
  }
  return value.trim();
}

export function validateBody(body, partial = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    invalid('Expected a JSON object.');
  }
  const fields = Object.keys(body);
  const allowed = ['area_code', 'area_name', 'description', 'is_active'];
  if (fields.some(key => !allowed.includes(key))) invalid('Unsupported service area field.');
  if (partial && !fields.length) invalid('Supply at least one field.');

  const values = { ...body };
  for (const [key, max] of [['area_code', 30], ['area_name', 120]]) {
    if (partial && !Object.hasOwn(values, key)) continue;
    const text = cleanText(values[key], key);
    if (!text || [...text].length > max) invalid(key + ' must contain 1 to ' + max + ' characters.');
    values[key] = text;
  }
  if (values.description != null) values.description = cleanText(values.description, 'description');
  if (Object.hasOwn(values, 'is_active') && typeof values.is_active !== 'boolean') {
    invalid('is_active must be a boolean.');
  }
  return values;
}

function positiveInteger(value, field) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    invalid(field + ' must be a positive integer.');
  }
  return Number(value);
}

export function validateQuery(query) {
  const page = positiveInteger(query.page ?? '1', 'page');
  const limit = positiveInteger(query.limit ?? '20', 'limit');
  if (limit > 100 || !Number.isSafeInteger((page - 1) * limit)) invalid('Invalid pagination.');
  const search = cleanText(query.search ?? '', 'search');
  const active = query.is_active;
  if (active !== undefined && !['true', 'false'].includes(active)) {
    invalid('is_active must be true or false.');
  }
  return { page, limit, search, active: active === undefined ? undefined : active === 'true' };
}
