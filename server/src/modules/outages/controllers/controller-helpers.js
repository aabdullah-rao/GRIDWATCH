import { validListFields } from '../validators/outage.validator.js';
import { isValidId } from '../../../utils/id.js';

export { isValidId as validBigIntId };

export const getUserId = (req) => {
  const id = req.user?.user_id;
  return isValidId(id) ? id : null;
};

// Express JSON parsing can normalize a zero-byte POST to {}.
export const hasEmptyJsonBody = ({ body, headers }) =>
  headers?.['content-length'] !== '0' && body != null && typeof body === 'object' &&
  Object.getPrototypeOf(body) === Object.prototype && Object.keys(body).length === 0;

export const reject = (res, status, message) =>
  res.status(status).json({ success: false, message, data: null });

export const validOutageId = async (id, validate) =>
  isValidId(id) && (await validate(id)) === true;

export { validOutageId as validPathId };

export const readController = (handle, validateQuery) => async (req, res, next) => {
  try {
    if (getUserId(req) === null) {
      return reject(res, 401, 'Authentication required.');
    }
    if (req.body != null || (!validateQuery && Object.keys(req.query ?? {}).length)) {
      return reject(res, 400, 'No body or query parameters expected.');
    }
    if (validateQuery) {
      const options = validateQuery(req.query);
      if (!options) return reject(res, 400, 'Invalid outage list query.');
      return await handle(req, res, options);
    }
    return await handle(req, res);
  } catch (error) {
    next(error);
  }
};

// The adapter owns scope semantics. Reject absent or structurally empty scopes.
const record = value => value != null && typeof value === 'object' &&
  Object.getPrototypeOf(value) === Object.prototype;

export const hasWriteAccess = grant => {
  if (!record(grant) || !Object.hasOwn(grant, 'allowed') || grant.allowed !== true ||
      !Object.hasOwn(grant, 'scope')) return false;
  const { scope } = grant;
  return typeof scope === 'symbol' || (record(scope) && Object.keys(scope).length > 0);
};

export const hasAccess = grant =>
  hasWriteAccess(grant) && Object.hasOwn(grant, 'project') && typeof grant.project === 'function';

export const historyController = ({ isValidId, authorizeHistory, readHistory, requireVisibleHistory }, fields, message) =>
  readController(async (req, res) => {
    const id = req.params?.outageId;
    if (!(await validOutageId(id, isValidId))) {
      return reject(res, 400, 'Invalid outage identifier.');
    }
    const grant = await authorizeHistory(req.user, id);
    if (!hasAccess(grant)) return reject(res, 403, 'Access denied.');

    const entries = await readHistory(id, grant.scope);
    if (entries == null) return reject(res, 404, 'Outage not found.');
    if (!Array.isArray(entries)) throw new TypeError('Invalid history result.');
    const hadEntries = entries.length > 0;
    const visible = await grant.project(entries);
    if (!Array.isArray(visible)) throw new TypeError('Invalid history projection.');
    if (requireVisibleHistory && hadEntries && !visible.length) return reject(res, 403, 'Access denied.');
    return res.status(200).json({
      success: true,
      message,
      data: visible.map(entry => historyEntry(entry, fields)),
    });
  });

// Limit even projected entries to the documented non-actor response fields.
const historyEntry = (entry, fields) => {
  const result = {};
  for (const key of fields) {
    const value = entry[key];
    if (key.endsWith('Id') && value !== null && !isValidId(value)) continue;
    if (value === null || typeof value === 'string') result[key] = value;
  }
  return result;
};

export function utcTimestamp(created) {
  if (!(created instanceof Date) &&
      (typeof created !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/.test(created))) {
    throw new TypeError('Invalid outage timestamp.');
  }
  const timestamp = new Date(created).toISOString();
  if (typeof created === 'string' && !timestamp.startsWith(created.slice(0, 19))) {
    throw new TypeError('Invalid outage timestamp.');
  }
  return timestamp;
}

export function outageOverview(row) {
  if (!isValidId(row?.outage_id) || typeof row.outage_reference !== 'string' ||
      !row.outage_reference.trim() || !validListFields(row)) {
    throw new TypeError('Invalid outage overview.');
  }

  return {
    outage_id: row.outage_id,
    outage_reference: row.outage_reference,
    outage_type: row.outage_type,
    priority: row.priority,
    severity: row.severity,
    current_status: row.current_status,
    created_at: utcTimestamp(row.created_at),
  };
}
