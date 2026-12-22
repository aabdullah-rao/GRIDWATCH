import env from './env.js';
import { isValidId } from '../utils/id.js';

export function parseWorkAreas(raw) {
  const result = new Map();
  try {
    const entries = JSON.parse(raw ?? '[]');
    if (!Array.isArray(entries)) throw new Error();
    for (const entry of entries) {
      const { user_id, areas } = entry;
      if (Object.keys(entry).length !== 2 || !isValidId(user_id) || result.has(user_id) ||
          !Array.isArray(areas) || !areas.every(isValidId)) throw new Error();
      result.set(user_id, areas);
    }
  } catch {
    throw new Error('Invalid WORK_ORDER_SCOPES configuration.');
  }
  return result;
}

export const workAreas = parseWorkAreas(env.WORK_ORDER_SCOPES);
