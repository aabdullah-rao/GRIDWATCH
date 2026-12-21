import { historyFields } from '../validators/diagnosis.validator.js';
import { prepareDiagnosisData } from '../services/diagnosis.service.js';
import { getUserId, reject, validPathId, validBigIntId, readController, hasAccess } from './controller-helpers.js';

// Only the scoped read can establish acceptance for the requested assignment.
function hasAcceptedAssignment(context) {
  return Object.hasOwn(context, 'assignmentStatus') && context.assignmentStatus === 'Accepted';
}

const diagnosisFields = [
  'fault_category', 'root_cause_category_id', 'diagnosis_details', 'arrived_at', 'diagnosed_at',
];

export const recordDiagnosisController = ({
  isValidId, isValidAssignmentId, authorizeDiagnosis, readDiagnosisContext,
  validateCategories, commitDiagnosis,
}) => async (req, res, next) => {
  try {
    const technicianId = getUserId(req);
    if (technicianId === null) return reject(res, 401, 'Authentication required.');

    const { outageId, assignmentId } = req.params ?? {};
    if (!(await validPathId(outageId, isValidId))) {
      return reject(res, 400, 'Invalid outage identifier.');
    }
    if (!(await validPathId(assignmentId, isValidAssignmentId))) {
      return reject(res, 400, 'Invalid assignment identifier.');
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some(key => !diagnosisFields.includes(key)) ||
        Object.keys(req.query ?? {}).length) {
      return reject(res, 400, 'Supply only diagnosis fields in the request body.');
    }

    const prepared = prepareDiagnosisData({
      ...body, outage_id: outageId, crew_assignment_id: assignmentId,
    }, technicianId);
    if (!prepared.success) return reject(res, 400, prepared.errors.join(' '));

    const grant = await authorizeDiagnosis(req.user, outageId, assignmentId);
    if (grant?.allowed !== true || grant.scope == null) {
      return reject(res, 403, 'Access denied.');
    }

    const context = await readDiagnosisContext(outageId, assignmentId, grant.scope);
    if (!context || context.outageId !== outageId || context.assignmentId !== assignmentId) {
      return reject(res, 404, 'Assignment not found for this outage.');
    }
    if (context.token == null) throw new Error('Missing diagnosis revision.');
    if (!hasAcceptedAssignment(context)) {
      return reject(res, 409, 'An accepted assignment is required.');
    }

    // The shared service also prepares repair fields. Keep them out of this write.
    const { repair_activity, repair_started_at, repair_completed_at, ...diagnosis } = prepared.data;
    const valid = await validateCategories(
      diagnosis.fault_category, diagnosis.root_cause_category_id, grant.scope
    );
    if (valid !== true) return reject(res, 400, 'Invalid diagnosis category.');

    const outcome = await commitDiagnosis(diagnosis, context.token, grant.scope);
    if (outcome === 'conflict') {
      return reject(res, 409, 'Diagnosis context changed. Refresh and retry.');
    }
    if (outcome !== 'committed') throw new Error('Diagnosis was not confirmed.');

    return res.status(201).json({
      success: true,
      message: 'Diagnosis recorded.',
      data: { diagnosed_at: diagnosis.diagnosed_at },
    });
  } catch (error) {
    next(error);
  }
};

const repairFields = ['repair_activity', 'repair_started_at', 'repair_completed_at'];

// Only return permitted diagnosis and repair values, never raw technician records.
export const getDiagnosisHistoryController = ({
  isValidId = validBigIntId, isValidAssignmentId = validBigIntId,
  authorizeDiagnosisHistory, readDiagnosisHistory,
}) => readController(async (req, res) => {
  const { outageId, assignmentId } = req.params ?? {};
  if (!(await validPathId(outageId, isValidId))) {
    return reject(res, 400, 'Invalid outage identifier.');
  }
  if (!(await validPathId(assignmentId, isValidAssignmentId))) {
    return reject(res, 400, 'Invalid assignment identifier.');
  }

  const grant = await authorizeDiagnosisHistory(req.user, outageId, assignmentId);
  if (!hasAccess(grant)) return reject(res, 403, 'Access denied.');

  const result = await readDiagnosisHistory(outageId, assignmentId, grant.scope);
  if (!result || result.outageId !== outageId || result.assignmentId !== assignmentId) {
    return reject(res, 404, 'Assignment not found for this outage.');
  }
  if (!Array.isArray(result.entries)) throw new TypeError('Invalid diagnosis history.');
  for (const entry of result.entries) {
    if ((Object.hasOwn(entry, 'outage_id') && entry.outage_id !== outageId) ||
        (Object.hasOwn(entry, 'crew_assignment_id') && entry.crew_assignment_id !== assignmentId)) {
      return reject(res, 404, 'Assignment not found for this outage.');
    }
  }
  const hadEntries = result.entries.length > 0;
  const permittedFields = new Set(result.entries.flatMap(entry => Object.keys(entry)));
  const visible = await grant.project(result.entries);
  if (!Array.isArray(visible)) throw new TypeError('Invalid diagnosis history projection.');

  const data = [];
  for (const entry of visible) {
    const item = {};
    for (const field of historyFields) {
      if (!permittedFields.has(field)) continue;
      const value = entry[field];
      if (value === null || typeof value === 'string' ||
          (field === 'root_cause_category_id' && Number.isSafeInteger(value))) {
        item[field] = value;
      }
    }
    if (Object.keys(item).length) data.push(item);
  }
  if (hadEntries && !data.length) return reject(res, 403, 'Access denied.');
  return res.status(200).json({
    success: true, message: 'Diagnosis and repair history retrieved.', data,
  });
});

export const recordRepairActivityController = ({
  isValidId, isValidAssignmentId, isValidDiagnosisId,
  authorizeRepair, readRepairContext, commitRepair,
}) => async (req, res, next) => {
  try {
    const technicianId = getUserId(req);
    if (technicianId === null) return reject(res, 401, 'Authentication required.');

    const { outageId, assignmentId, diagnosisId } = req.params ?? {};
    if (!(await validPathId(outageId, isValidId))) {
      return reject(res, 400, 'Invalid outage identifier.');
    }
    if (!(await validPathId(assignmentId, isValidAssignmentId))) {
      return reject(res, 400, 'Invalid assignment identifier.');
    }
    if (!(await validPathId(diagnosisId, isValidDiagnosisId))) {
      return reject(res, 400, 'Invalid diagnosis identifier.');
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some(key => !repairFields.includes(key)) ||
        Object.keys(req.query ?? {}).length) {
      return reject(res, 400, 'Supply only repair activity fields.');
    }

    const target = { outageId, assignmentId, diagnosisId };
    const grant = await authorizeRepair(req.user, target);
    if (grant?.allowed !== true || grant.scope == null) {
      return reject(res, 403, 'Access denied.');
    }
    const context = await readRepairContext(target, grant.scope);
    if (!context || context.outageId !== outageId || context.assignmentId !== assignmentId ||
        context.diagnosisId !== diagnosisId) {
      return reject(res, 404, 'Diagnosis not found for this assignment.');
    }
    if (context.token == null) throw new Error('Missing repair revision.');
    if (!hasAcceptedAssignment(context)) {
      return reject(res, 409, 'An accepted assignment is required.');
    }

    // Use the stored diagnosis for validation only. Never write it back.
    const prepared = prepareDiagnosisData({
      ...body,
      outage_id: outageId,
      crew_assignment_id: assignmentId,
      diagnosis_details: context.diagnosis_details,
      fault_category: context.fault_category,
    }, technicianId);
    if (!prepared.success) return reject(res, 400, prepared.errors.join(' '));

    const { repair_activity, repair_started_at, repair_completed_at } = prepared.data;
    if (!repair_activity) return reject(res, 400, 'repair_activity is required.');
    if (repair_started_at && repair_completed_at &&
        Date.parse(repair_completed_at) < Date.parse(repair_started_at)) {
      return reject(res, 400, 'Repair completion cannot precede the start.');
    }

    const repair = { repair_activity };
    if (repair_started_at) repair.repair_started_at = repair_started_at;
    if (repair_completed_at) repair.repair_completed_at = repair_completed_at;
    const outcome = await commitRepair(target, repair, technicianId, context.token, grant.scope);
    if (outcome === 'conflict') {
      return reject(res, 409, 'Repair context changed. Refresh and retry.');
    }
    if (outcome !== 'committed') throw new Error('Repair activity was not confirmed.');
    return res.status(201).json({
      success: true, message: 'Repair activity recorded.', data: null,
    });
  } catch (error) {
    next(error);
  }
};

export const updateRootCauseController = ({
  isValidId, isValidAssignmentId, isValidDiagnosisId,
  authorizeRootCause, readRootCauseContext, validateCategories, commitRootCause,
}) => async (req, res, next) => {
  try {
    const technicianId = getUserId(req);
    if (technicianId === null) return reject(res, 401, 'Authentication required.');

    const { outageId, assignmentId, diagnosisId } = req.params ?? {};
    if (!(await validPathId(outageId, isValidId))) {
      return reject(res, 400, 'Invalid outage identifier.');
    }
    if (!(await validPathId(assignmentId, isValidAssignmentId))) {
      return reject(res, 400, 'Invalid assignment identifier.');
    }
    if (!(await validPathId(diagnosisId, isValidDiagnosisId))) {
      return reject(res, 400, 'Invalid diagnosis identifier.');
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        !Object.hasOwn(body, 'root_cause_category_id') || Object.keys(body).length !== 1 ||
        Object.keys(req.query ?? {}).length) {
      return reject(res, 400, 'Supply only root_cause_category_id.');
    }
    const categoryId = body.root_cause_category_id;
    if (categoryId == null || typeof categoryId === 'object' || typeof categoryId === 'boolean' ||
        (typeof categoryId === 'string' && !categoryId.trim())) {
      return reject(res, 400, 'Supply a root-cause category reference.');
    }

    const target = { outageId, assignmentId, diagnosisId };
    const grant = await authorizeRootCause(req.user, target);
    if (grant?.allowed !== true || grant.scope == null) {
      return reject(res, 403, 'Access denied.');
    }
    const context = await readRootCauseContext(target, grant.scope);
    if (!context || context.outageId !== outageId || context.assignmentId !== assignmentId ||
        context.diagnosisId !== diagnosisId) {
      return reject(res, 404, 'Diagnosis not found for this assignment.');
    }
    if (context.token == null || typeof context.fault_category !== 'string' ||
        !context.fault_category.trim()) {
      throw new Error('Incomplete root-cause context.');
    }
    if (!hasAcceptedAssignment(context)) {
      return reject(res, 409, 'An accepted assignment is required.');
    }

    // Check against the stored fault category and pass only the new reference for writing.
    const valid = await validateCategories(context.fault_category.trim(), categoryId, grant.scope);
    if (valid !== true) return reject(res, 400, 'Invalid root-cause category.');

    const outcome = await commitRootCause(target, categoryId, technicianId, context.token, grant.scope);
    if (outcome === 'conflict') {
      return reject(res, 409, 'Diagnosis changed. Refresh and retry.');
    }
    if (outcome !== 'committed') throw new Error('Root-cause update was not confirmed.');
    return res.status(200).json({
      success: true, message: 'Root-cause category updated.', data: null,
    });
  } catch (error) {
    next(error);
  }
};
