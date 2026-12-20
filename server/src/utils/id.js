// PostgreSQL positive BIGINTs stay decimal strings at every API boundary.
export const isValidId = id => typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id) &&
  BigInt(id) <= 9223372036854775807n;
