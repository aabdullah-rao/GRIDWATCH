import db from '../../../config/data-source.js';
import AssignmentHistory from '../../../database/entities/assignment-history.entity.js';
import { utcTimestamp } from '../controllers/controller-helpers.js';
import { allowedAssignmentStatuses } from '../validators/crew-assignment.validator.js';
import { withAuthorizedOutage } from './outage-list.js';
import { requireSectionAccess } from './outage-summaries.js';

export const createReadAssignmentHistory = (resolveOutageIds, authorize, dataSource = db) =>
  (id, scope) => withAuthorizedOutage(id, scope, resolveOutageIds, dataSource, async manager => {
    const { historyIds, assignmentIds } = await requireSectionAccess(
      manager, scope, id, 'assignment-history', authorize, ['historyIds', 'assignmentIds']
    );

    // Each event must be authorized for its own assignment, including repeat attempts.
    const remaining = new Map(historyIds.map((event, index) => [event, assignmentIds[index]]));
    if (historyIds.length !== assignmentIds.length || remaining.size !== historyIds.length) {
      throw Object.assign(new Error('Access denied.'), { status: 403 });
    }
    if (!historyIds.length) return [];

    const rows = await manager.getRepository(AssignmentHistory).createQueryBuilder('history')
      .innerJoin('history.crew_assignment', 'assignment')
      .select([
        'assignment.outage_id AS outage_id',
        'history.assignment_history_id AS assignment_history_id',
        'history.crew_assignment_id AS crew_assignment_id',
        'history.from_status AS from_status',
        'history.to_status AS to_status',
        'history.acted_at AS acted_at',
      ])
      .where('assignment.outage_id = :id', { id })
      // PostgreSQL pairs the two arrays by position rather than mixing allowed IDs.
      .andWhere(`(history.assignment_history_id, history.crew_assignment_id) IN
        (SELECT * FROM unnest(CAST(:historyIds AS bigint[]), CAST(:assignmentIds AS bigint[])))`,
        { historyIds, assignmentIds })
      .orderBy('history.acted_at', 'ASC')
      .addOrderBy('history.assignment_history_id', 'ASC')
      .getRawMany();

    if (!Array.isArray(rows) || rows.length !== remaining.size) {
      throw new TypeError('Incomplete assignment history.');
    }
    return Array.from(rows, row => {
      const { assignment_history_id, crew_assignment_id, from_status, to_status } = row;
      if (row.outage_id !== id || !remaining.has(assignment_history_id) ||
          remaining.get(assignment_history_id) !== crew_assignment_id) {
        throw new TypeError('Unexpected assignment history record.');
      }
      remaining.delete(assignment_history_id);
      if (!allowedAssignmentStatuses.includes(to_status) ||
          (from_status === null ? to_status !== 'Pending' : !allowedAssignmentStatuses.includes(from_status))) {
        throw new TypeError('Invalid assignment history status.');
      }
      return { assignmentId: crew_assignment_id, from_status, to_status, acted_at: utcTimestamp(row.acted_at) };
    });
  });
