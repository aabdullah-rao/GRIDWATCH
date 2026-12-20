import { prepareOutageData } from '../services/outage.service.js';
import { prepareStatusChange } from '../services/outage-status.service.js';
import { validatePrioritySeverity, validateListQuery, validListFields } from '../validators/outage.validator.js';
import {
  getUserId, validBigIntId, reject, validOutageId, validPathId, readController, hasAccess, historyController,
} from './controller-helpers.js';

// persistOutage receives prepared fields and resolves to the saved outage.
export const createOutageController = (persistOutage) => async (req, res, next) => {
  try {
    const reporterId = getUserId(req);
    if (reporterId === null) {
      return reject(res, 401, 'Authentication required.');
    }

    const prepared = prepareOutageData(req.body, reporterId);
    if (!prepared.success) {
      return res.status(400).json({
        success: false,
        message: prepared.errors.join(' '),
        data: null,
      });
    }

    const outage = await persistOutage(prepared.data);
    return res.status(201).json({
      success: true,
      message: 'Outage created successfully.',
      data: {
        outage_id: outage.outage_id,
        outage_reference: outage.outage_reference,
        outage_type: outage.outage_type,
        priority: outage.priority,
        severity: outage.severity,
        current_status: outage.current_status,
      },
    });
  } catch (error) {
    next(error);
  }
};

function listItem(row) {
  if (!validBigIntId(row?.outage_id) || typeof row.outage_reference !== 'string' ||
      !row.outage_reference.trim() || !validListFields(row)) {
    throw new TypeError('Invalid outage list item.');
  }

  const created = row.created_at;
  if (!(created instanceof Date) &&
      (typeof created !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/.test(created))) {
    throw new TypeError('Invalid outage creation timestamp.');
  }
  const timestamp = new Date(created).toISOString();
  if (typeof created === 'string' && !timestamp.startsWith(created.slice(0, 19))) {
    throw new TypeError('Invalid outage creation timestamp.');
  }

  return {
    outage_id: row.outage_id,
    outage_reference: row.outage_reference,
    outage_type: row.outage_type,
    priority: row.priority,
    severity: row.severity,
    current_status: row.current_status,
    created_at: timestamp,
  };
}

export const listOutagesController = ({ authorizeList, readList }) =>
  readController(async (req, res, options) => {
    const grant = await authorizeList(req.user);
    if (!hasAccess(grant)) return reject(res, 403, 'Access denied.');

    // Both the page and count must come from the same authorized, filtered set.
    const { page, limit, offset } = options;
    const { records, total } = await readList(grant.scope, options);
    if (!Number.isSafeInteger(total) || total < 0 || !Array.isArray(records)) {
      throw new TypeError('Invalid outage list result.');
    }
    const expected = Math.min(limit, Math.max(0, total - offset));
    if (records.length !== expected) throw new TypeError('Inconsistent outage page.');

    const visible = await grant.project(records);
    if (!Array.isArray(visible) || visible.length !== expected) {
      throw new TypeError('Invalid outage list projection.');
    }
    const data = Array.from(visible, listItem);
    const meta = { page, limit, total, totalPages: Math.ceil(total / limit) };
    return res.status(200).json({ success: true, message: 'Outages retrieved.', data, meta });
  }, validateListQuery);

export const getOutageController = ({ isValidId, authorizeDetail, readDetail }) =>
  readController(async (req, res) => {
    const id = req.params?.outageId;
    if (!(await validOutageId(id, isValidId))) {
      return reject(res, 400, 'Invalid outage identifier.');
    }
    const grant = await authorizeDetail(req.user, id);
    if (!hasAccess(grant)) return reject(res, 403, 'Access denied.');

    const record = await readDetail(id, grant.scope);
    if (record == null) return reject(res, 404, 'Outage not found.');
    const data = await grant.project(record);
    if (data == null) return reject(res, 403, 'Access denied.');
    return res.status(200).json({ success: true, message: 'Outage retrieved.', data });
  });

export const getOutageStatusHistoryController = (deps) =>
  historyController(deps, ['from_status', 'to_status', 'reason', 'acted_at'], 'Status history retrieved.');

const affectedResources = new Set(['service-areas', 'zones', 'assets']);

// Supply adapters only for approved outage relationships. No implicit links.
export const associateAffectedResourceController = ({
  isValidId, authorizeAssociation, associations,
}) => async (req, res, next) => {
  try {
    const actor = getUserId(req);
    if (actor === null) return reject(res, 401, 'Authentication required.');
    const { outageId, resource, resourceId } = req.params ?? {};
    if (req.body != null || Object.keys(req.query ?? {}).length) {
      return reject(res, 400, 'No body or query parameters expected.');
    }
    if (!(await validOutageId(outageId, isValidId))) {
      return reject(res, 400, 'Invalid outage identifier.');
    }
    if (!affectedResources.has(resource)) {
      return reject(res, 400, 'Unsupported affected resource.');
    }
    const adapter = associations?.get(resource);
    if (!adapter) return reject(res, 400, 'Association unavailable for this resource.');
    if (typeof resourceId !== 'string' || !resourceId.trim() ||
        (await adapter.isValidId(resourceId)) !== true) {
      return reject(res, 400, 'Invalid resource identifier.');
    }

    const target = { outageId, resource, resourceId };
    const grant = await authorizeAssociation(req.user, target);
    if (grant?.allowed !== true || grant.scope == null) {
      return reject(res, 403, 'Access denied.');
    }
    const snapshot = await adapter.read(target, grant.scope);
    if (snapshot?.outageExists === false) return reject(res, 404, 'Outage not found.');
    if (snapshot?.resourceExists === false) return reject(res, 404, 'Resource not found.');
    if (snapshot?.outageExists !== true || snapshot.resourceExists !== true ||
        typeof snapshot.linked !== 'boolean' || snapshot.token == null) {
      throw new Error('Incomplete association snapshot.');
    }
    const duplicate = () => reject(res, 409, 'Resource already associated.');
    if (snapshot.linked) return duplicate();

    const outcome = await adapter.commit(target, snapshot.token, actor, grant.scope);
    if (outcome === 'duplicate') return duplicate();
    if (outcome === 'conflict') return reject(res, 409, 'Association changed. Refresh and try again.');
    if (outcome !== 'committed') throw new Error('Association was not confirmed.');
    return res.status(200).json({
      success: true, message: 'Affected resource associated.', data: null,
    });
  } catch (error) {
    next(error);
  }
};

export const updateOutagePrioritySeverityController = ({
  isValidId, authorizeAssessment, readAssessment, commitAssessment,
}) => async (req, res, next) => {
  try {
    const actor = getUserId(req);
    if (actor === null) return reject(res, 401, 'Authentication required.');
    const id = req.params?.outageId;
    if (!(await validOutageId(id, isValidId))) {
      return reject(res, 400, 'Invalid outage identifier.');
    }
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return reject(res, 400, 'Request body must be a valid object.');
    }
    const { priority, severity } = req.body;
    const change = { priority, severity };
    const errors = validatePrioritySeverity(change);
    if (errors.length) return reject(res, 400, errors.join(' '));

    const grant = await authorizeAssessment(req.user, id, change);
    if (grant?.allowed !== true || grant.scope == null) {
      return reject(res, 403, 'Access denied.');
    }
    const snapshot = await readAssessment(id, grant.scope);
    if (snapshot == null) return reject(res, 404, 'Outage not found.');
    if (snapshot.token == null) throw new Error('Missing assessment revision.');

    const outcome = await commitAssessment(id, snapshot.token, change, actor, grant.scope);
    if (outcome === 'conflict') {
      return reject(res, 409, 'Assessment changed. Refresh and try again.');
    }
    if (outcome !== 'committed') throw new Error('Assessment update was not confirmed.');
    return res.status(200).json({
      success: true, message: 'Assessment updated.', data: { priority, severity },
    });
  } catch (error) {
    next(error);
  }
};

const classificationFields = new Set(['reason', 'priority', 'severity']);

// These valid transitions need more than a status and history write.
const restrictedTransitions = [
  ['Under Review', 'Classified'],
  ['Awaiting Crew', 'Crew Assigned'],
  ['Crew Assigned', 'Awaiting Crew'],
  ['Repair In Progress', 'Pending Restoration Approval'],
  ['Pending Restoration Approval', 'Repair In Progress'],
  ['Pending Restoration Approval', 'Restored'],
  ['Restored', 'Closed'],
];

const transitionController = ({
  isValidId, readStatus, authorizeTransition, commitStatusChange,
  isValidAssignmentId, authorizeFieldAssignment,
  authorizeClassification, commitClassification,
}, classification) => async (req, res, next) => {
  try {
    const actor = getUserId(req);
    if (actor === null) return reject(res, 401, 'Authentication required.');
    const id = req.params?.outageId;
    if (!(await validOutageId(id, isValidId))) {
      return reject(res, 400, 'Invalid outage identifier.');
    }
    let assessment = null;
    if (classification && req.body !== undefined) {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).some(key => !classificationFields.has(key))) {
        return reject(res, 400, 'Invalid classification input.');
      }
      if (Object.hasOwn(body, 'priority') || Object.hasOwn(body, 'severity')) {
        assessment = { priority: body.priority, severity: body.severity };
        const errors = validatePrioritySeverity(assessment);
        if (errors.length) return reject(res, 400, errors.join(' '));
      }
    }
    const target = classification ? 'Classified' : req.body?.to_status;
    if (typeof target !== 'string' || !target.trim()) {
      return reject(res, 400, 'A target status is required.');
    }

    const snapshot = await readStatus(id, req.user);
    if (snapshot == null) return reject(res, 404, 'Outage not found.');
    const { status, token } = snapshot;
    if (typeof status !== 'string' || !status.trim() || token == null) {
      throw new Error('Incomplete outage status snapshot.');
    }
    const allowed = classification
      ? await authorizeClassification(req.user, id, status, target, assessment)
      : await authorizeTransition(req.user, id, status, target);
    if (allowed !== true) return reject(res, 403, 'Access denied.');

    if (!classification) {
      for (const [from, to] of restrictedTransitions) {
        if (status === from && target === to) {
          return reject(res, 403, 'This transition requires a dedicated workflow.');
        }
      }
    }

    const prepared = prepareStatusChange(status, target, actor, req.body?.reason);
    if (!prepared.success) return reject(res, 400, prepared.errors.join(' '));

    // Outage access alone does not authorize work on a particular assignment.
    const fieldStep = (status === 'Crew Assigned' && target === 'Response In Progress') ||
      (status === 'Response In Progress' && target === 'Repair In Progress');
    if (fieldStep) {
      const assignment = snapshot.assignment;
      if (assignment?.outageId !== id || typeof isValidAssignmentId !== 'function' ||
          !(await validPathId(assignment.assignmentId, isValidAssignmentId))) {
        return reject(res, 403, 'Access denied.');
      }
      if (typeof authorizeFieldAssignment !== 'function' ||
          (await authorizeFieldAssignment(req.user, id, assignment.assignmentId, target)) !== true) {
        return reject(res, 403, 'Access denied.');
      }
      if (!Object.hasOwn(assignment, 'status') || assignment.status !== 'Accepted') {
        return reject(res, 409, 'An accepted assignment is required.');
      }
    }

    // Only acknowledge a committed status change and matching history entry.
    let outcome;
    if (classification) {
      outcome = await commitClassification(id, token, prepared.data, assessment);
    } else if (fieldStep) {
      outcome = await commitStatusChange(id, token, prepared.data, snapshot.assignment.assignmentId);
    } else {
      outcome = await commitStatusChange(id, token, prepared.data);
    }
    if (outcome === 'conflict') {
      return reject(res, 409, 'Outage status changed. Refresh and try again.');
    }
    if (outcome !== 'committed') throw new Error('Status change was not confirmed.');

    const { from_status, to_status, reason } = prepared.data;
    return res.status(200).json({
      success: true,
      message: classification ? 'Outage classified.' : 'Status updated.',
      data: classification ? { from_status, to_status } : { from_status, to_status, reason },
    });
  } catch (error) {
    next(error);
  }
};

export const updateOutageStatusController = (deps) => transitionController(deps, false);
export const classifyOutageController = (deps) => transitionController(deps, true);
