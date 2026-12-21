import { isValidId } from '../utils/id.js';
import env from './env.js';

export function parseScopes(raw) {
  const scopes = new Map();
  if (!raw) return scopes;
  try {
    const entries = JSON.parse(raw);
    if (!Array.isArray(entries)) throw new Error();
    for (const entry of entries) {
      const { user_id, outages, areas } = entry;
      if (!isValidId(user_id) || scopes.has(user_id) || Object.keys(entry).length !== 3 ||
          ![outages, areas].every(ids => Array.isArray(ids) && ids.every(isValidId))) throw new Error();
      scopes.set(user_id, { outages, areas });
    }
  } catch {
    throw new Error('Invalid OUTAGE_SCOPES configuration.');
  }
  return scopes;
}

export const outageScopes = parseScopes(env.OUTAGE_SCOPES);
