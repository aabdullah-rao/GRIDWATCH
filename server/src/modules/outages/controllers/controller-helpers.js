import { validListFields } from '../validators/outage.validator.js';

export const validBigIntId = (id) => {
  if (typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id)) return false;
  return BigInt(id) <= 9223372036854775807n;
};

export const getUserId = (req) => {
  const id = req.user?.user_id;
  return validBigIntId(id) ? id : null;
};

export const reject = (res, status, message) =>
  res.status(status).json({ success: false, message, data: null });

export const validOutageId = async (id, isValidId) =>
  typeof id === 'string' && id.trim() !== '' && (await isValidId(id)) === true;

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

// Each grant supplies a mandatory read scope and a safe response projection.
export const hasAccess = (grant) =>
  grant?.allowed === true && grant.scope != null && typeof grant.project === 'function';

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
  if (!validBigIntId(row?.outage_id) || typeof row.outage_reference !== 'string' ||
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
