import db from '../../../config/data-source.js';
import Outage from '../../../database/entities/outage.entity.js';
import { validBigIntId } from '../controllers/controller-helpers.js';

const fields = [
  'outage_id', 'outage_reference', 'outage_type', 'priority',
  'severity', 'current_status', 'created_at',
];

function denyAccess() {
  const error = new Error('Access denied.');
  error.status = 403;
  throw error;
}

export const createReadList = (resolveOutageIds, dataSource = db) => async (scope, options) => {
  // Only the backend can issue a scope token. The resolver must recognize it.
  if (typeof scope !== 'symbol' || typeof resolveOutageIds !== 'function') denyAccess();

  const { offset, limit, search } = options;
  if (!Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new TypeError('Invalid outage pagination.');
  }

  // Keep authorization, count and page on one snapshot.
  return dataSource.transaction('REPEATABLE READ', async manager => {
    const ids = await resolveOutageIds(manager, scope);
    if (!Array.isArray(ids)) denyAccess();
    for (const id of ids) {
      if (!validBigIntId(id)) denyAccess();
    }
    if (ids.length === 0) return { records: [], total: 0 };

    const query = manager.getRepository(Outage).createQueryBuilder('outage')
      .select(fields.map(field => 'outage.' + field))
      .where('outage.outage_id = ANY(:ids)', { ids });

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
