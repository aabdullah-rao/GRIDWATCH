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

export const historyController = ({ isValidId, authorizeHistory, readHistory }, fields, message) =>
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
    const visible = await grant.project(entries);
    if (!Array.isArray(visible)) throw new TypeError('Invalid history projection.');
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
