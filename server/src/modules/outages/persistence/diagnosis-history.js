import db from '../../../config/data-source.js';
import CrewAssignment from '../../../database/entities/crew-assignment.entity.js';
import OutageDiagnosis from '../../../database/entities/outage-diagnosis.entity.js';
import { validBigIntId, utcTimestamp } from '../controllers/controller-helpers.js';
import { historyFields } from '../validators/diagnosis.validator.js';
import { withAuthorizedOutage } from './outage-list.js';
import { requireSectionAccess } from './outage-summaries.js';

function projectDiagnosis(row, fields) {
  const entry = {};
  for (const field of fields) {
    const value = row[field];
    if (value === null && field !== 'diagnosed_at' && field !== 'diagnosis_details') {
      entry[field] = null;
    } else if (field.endsWith('_at')) {
      entry[field] = utcTimestamp(value);
    } else if (field === 'root_cause_category_id' ? validBigIntId(value) : typeof value === 'string') {
      entry[field] = value;
    } else {
      throw new TypeError('Invalid diagnosis history field.');
    }
  }
  return entry;
}

export const createReadDiagnosisHistory = (resolveOutageIds, authorize, dataSource = db) =>
  async (outageId, assignmentId, scope) => {
    if (!validBigIntId(assignmentId)) {
      throw Object.assign(new Error('Invalid assignment identifier.'), { status: 400 });
    }
    return withAuthorizedOutage(outageId, scope, resolveOutageIds, dataSource, async manager => {
      const grant = await requireSectionAccess(
        manager, scope, outageId, 'diagnosis-history', authorize, ['assignmentIds', 'diagnosisIds'], assignmentId
      );
      const { assignmentIds, diagnosisIds, fields } = grant;
      const remaining = new Set(diagnosisIds);
      if (grant.assignmentId !== assignmentId || !assignmentIds.includes(assignmentId) ||
          remaining.size !== diagnosisIds.length || !Array.isArray(fields) || !fields.length ||
          new Set(fields).size !== fields.length || !Array.from(fields).every(field => historyFields.includes(field))) {
        throw Object.assign(new Error('Access denied.'), { status: 403 });
      }

      // Independent foreign keys do not guarantee that the assignment belongs to this outage.
      const assignment = await manager.getRepository(CrewAssignment).createQueryBuilder('assignment')
        .select(['assignment.outage_id', 'assignment.crew_assignment_id'])
        .where('assignment.outage_id = :outageId', { outageId })
        .andWhere('assignment.crew_assignment_id = :assignmentId', { assignmentId })
        .andWhere('assignment.crew_assignment_id = ANY(:assignmentIds)', { assignmentIds })
        .getOne();
      if (assignment?.outage_id !== outageId || assignment.crew_assignment_id !== assignmentId) return null;
      if (!diagnosisIds.length) return { outageId, assignmentId, entries: [] };

      const rows = await manager.getRepository(OutageDiagnosis).createQueryBuilder('diagnosis')
        .select(['diagnosis.diagnosis_id', 'diagnosis.outage_id', 'diagnosis.crew_assignment_id',
          ...fields.map(field => 'diagnosis.' + field)])
        .where('diagnosis.outage_id = :outageId', { outageId })
        .andWhere('diagnosis.crew_assignment_id = :assignmentId', { assignmentId })
        .andWhere('diagnosis.diagnosis_id = ANY(:diagnosisIds)', { diagnosisIds })
        .orderBy('diagnosis.diagnosed_at', 'ASC')
        .addOrderBy('diagnosis.diagnosis_id', 'ASC')
        .getMany();

      if (!Array.isArray(rows) || rows.length !== remaining.size) {
        throw new TypeError('Incomplete diagnosis history.');
      }
      const entries = Array.from(rows, row => {
        if (row?.outage_id !== outageId || row.crew_assignment_id !== assignmentId ||
            !remaining.delete(row.diagnosis_id)) {
          throw new TypeError('Unexpected diagnosis record.');
        }
        return projectDiagnosis(row, fields);
      });
      return { outageId, assignmentId, entries };
    });
  };
