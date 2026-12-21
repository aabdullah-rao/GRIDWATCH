import db from '../../../config/data-source.js';
import Outage from '../../../database/entities/outage.entity.js';
import { validBigIntId, outageOverview } from '../controllers/controller-helpers.js';

const fields = [
  'outage_id', 'outage_reference', 'outage_type', 'priority',
  'severity', 'current_status', 'created_at',
];

function denyAccess() {
  const error = new Error('Access denied.');
  error.status = 403;
  throw error;
}

function checkScope(scope, resolveOutageIds) {
  // Only the backend can issue a scope token. The resolver must recognize it.
  if (typeof scope !== 'symbol' || typeof resolveOutageIds !== 'function') denyAccess();
}

async function scopedQuery(manager, scope, resolveOutageIds, id) {
  const ids = await resolveOutageIds(manager, scope);
  if (!Array.isArray(ids)) denyAccess();
  for (const allowedId of ids) {
    if (!validBigIntId(allowedId)) denyAccess();
  }
  if (ids.length === 0 || (id !== undefined && !ids.includes(id))) return null;

  return manager.getRepository(Outage).createQueryBuilder('outage')
    .select(fields.map(field => 'outage.' + field))
    .where('outage.outage_id = ANY(:ids)', { ids });
}

export const createReadList = (resolveOutageIds, dataSource = db) => async (scope, options) => {
  checkScope(scope, resolveOutageIds);

  const { offset, limit, search } = options;
  if (!Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new TypeError('Invalid outage pagination.');
  }

  // Keep authorization, count and page on one snapshot.
  return dataSource.transaction('REPEATABLE READ', async manager => {
    const query = await scopedQuery(manager, scope, resolveOutageIds);
    if (!query) return { records: [], total: 0 };

    if (search) {
      // PostgreSQL ILIKE uses backslash to escape literal %, _ and backslash.
      const pattern = '%' + search.replace(/[\\%_]/g, '\\$&') + '%';
      query.andWhere('outage.outage_reference ILIKE :pattern', { pattern });
    }
    for (const field of ['outage_type', 'priority', 'severity', 'current_status']) {
      if (options[field] !== undefined) {
        query.andWhere('outage.' + field + ' = :' + field, { [field]: options[field] });
      }
    }

    const total = await query.getCount();
    if (offset >= total) return { records: [], total };

    const rows = await query.orderBy('outage.created_at', 'DESC')
      .addOrderBy('outage.outage_id', 'DESC')
      .skip(offset).take(limit).getMany();

    const records = rows.map(row => {
      const item = {};
      for (const field of fields) item[field] = row[field];
      return item;
    });
    return { records, total };
  });
};

export async function withAuthorizedOutage(id, scope, resolveOutageIds, dataSource, read) {
  if (!validBigIntId(id)) {
    const error = new Error('Invalid outage identifier.');
    error.status = 400;
    throw error;
  }
  checkScope(scope, resolveOutageIds);

  return dataSource.transaction('REPEATABLE READ', async manager => {
    const query = await scopedQuery(manager, scope, resolveOutageIds, id);
    if (!query) return null;

    if (read) query.select(['outage.outage_id']);
    const row = await query.andWhere('outage.outage_id = :id', { id }).getOne();
    if (row === null) return null;
    if (row?.outage_id !== id) throw new TypeError('Unexpected outage identifier.');
    return read ? read(manager) : outageOverview(row);
  });
}

export const createReadDetail = (resolveOutageIds, dataSource = db) => (id, scope) =>
  withAuthorizedOutage(id, scope, resolveOutageIds, dataSource);
