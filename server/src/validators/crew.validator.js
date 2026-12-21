function invalid(message) {
  throw Object.assign(new Error(message), { statusCode: 400 });
}

function positiveInteger(value, field) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) ||
      !Number.isSafeInteger(Number(value))) {
    invalid(field + ' must be a positive integer.');
  }
  return Number(value);
}

function id(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,18}$/.test(value) ||
      BigInt(value) > 9223372036854775807n) {
    invalid('Invalid service area ID.');
  }
  return value;
}

export function validateCrewId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,18}$/.test(value) ||
      BigInt(value) > 9223372036854775807n) {
    invalid('Invalid crew ID.');
  }
  return value;
}

export function validateCrewQuery(query) {
  const allowed = new Set(['page', 'limit', 'search', 'status', 'home_service_area_id']);
  if (Object.entries(query).some(([key, value]) => !allowed.has(key) || typeof value !== 'string')) {
    invalid('Invalid crew query.');
  }

  const page = positiveInteger(query.page ?? '1', 'page');
  const limit = positiveInteger(query.limit ?? '20', 'limit');
  if (limit > 100 || !Number.isSafeInteger((page - 1) * limit)) invalid('Invalid pagination.');

  const search = query.search ?? '';
  if (!search.isWellFormed() || search.includes('\0') || [...search].length > 100) {
    invalid('Invalid search.');
  }
  if (query.status !== undefined && !['active', 'inactive'].includes(query.status)) {
    invalid('Invalid crew status.');
  }

  return {
    page,
    limit,
    search: search.trim(),
    active: query.status === undefined ? undefined : query.status === 'active',
    homeServiceAreaId: query.home_service_area_id === undefined ? undefined : id(query.home_service_area_id),
  };
}
