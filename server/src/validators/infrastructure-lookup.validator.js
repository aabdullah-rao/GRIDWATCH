import { validateQuery } from './service-area.validator.js';

function invalid() {
  throw Object.assign(new Error('Invalid lookup query.'), { statusCode: 400 });
}

export function validateLookup(query, allowedIds) {
  const filters = {};
  for (const [key, value] of Object.entries(query)) {
    if (typeof value !== 'string') invalid(); // Includes repeated parameters.
    if (['page', 'limit', 'search'].includes(key)) continue;
    if (!allowedIds.includes(key) || !/^[1-9]\d{0,18}$/.test(value) ||
        BigInt(value) > 9223372036854775807n) invalid();
    filters[key] = value;
  }

  const { page, limit, search } = validateQuery(query);
  return { page, limit, search, filters };
}
