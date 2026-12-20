import db from '../../../config/data-source.js';
import OutageStatusHistory from '../../../database/entities/outage-status-history.entity.js';
import { utcTimestamp } from '../controllers/controller-helpers.js';
import { outageStatuses } from '../validators/outage-status.validator.js';
import { withAuthorizedOutage } from './outage-list.js';
import { requireSectionAccess } from './outage-summaries.js';

export const createReadHistory = (resolveOutageIds, authorize, dataSource = db) => (id, scope) =>
  withAuthorizedOutage(id, scope, resolveOutageIds, dataSource, async manager => {
    const { historyIds } = await requireSectionAccess(
      manager, scope, id, 'status-history', authorize, ['historyIds']
    );
    const rows = await manager.getRepository(OutageStatusHistory).createQueryBuilder('history')
      .select([
        'history.outage_id', 'history.outage_status_history_id',
        'history.from_status', 'history.to_status', 'history.changed_at',
      ])
      .where('history.outage_id = :id', { id })
      .andWhere('history.outage_status_history_id = ANY(:historyIds)', { historyIds })
      .orderBy('history.changed_at', 'ASC')
      .addOrderBy('history.outage_status_history_id', 'ASC')
      .getMany();

    // Every authorized event must appear exactly once in this snapshot.
    const remaining = new Set(historyIds);
    if (!Array.isArray(rows) || rows.length !== historyIds.length || remaining.size !== rows.length) {
      throw new TypeError('Incomplete outage history.');
    }
    return Array.from(rows, row => {
      if (row?.outage_id !== id || !remaining.delete(row.outage_status_history_id)) {
        throw new TypeError('Unexpected outage history record.');
      }
      const { from_status, to_status } = row;
      if (!outageStatuses.has(to_status) ||
          (from_status === null ? to_status !== 'New' : !outageStatuses.has(from_status))) {
        throw new TypeError('Invalid outage history status.');
      }
      return { from_status, to_status, acted_at: utcTimestamp(row.changed_at) };
    });
  });
