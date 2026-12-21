import {
  prepareCrewAssignment, prepareCrewAcceptance, prepareCrewRejection,
} from '../services/crew-assignment.service.js';
import { prepareStatusChange } from '../services/outage-status.service.js';
import { getUserId, reject, validOutageId, validBigIntId, historyController } from './controller-helpers.js';

// Assignment history excludes actors and reasons, including for rejected crews.
export const getCrewAssignmentHistoryController = ({
  isValidId = validBigIntId, authorizeAssignmentHistory, readAssignmentHistory,
}) => historyController(
  {
    isValidId, authorizeHistory: authorizeAssignmentHistory,
    readHistory: readAssignmentHistory, requireVisibleHistory: true,
  },
  ['assignmentId', 'previousId', 'from_status', 'to_status', 'acted_at'],
  'Assignment history retrieved.'
);

export const createCrewAssignmentController = (deps) => assignmentController(deps, false);
export const reassignCrewController = (deps) => assignmentController(deps, true);

// Both operations create a new assignment. Only reassignment references a rejection.
function assignmentController({
  initialStatus, isValidId, isValidCrewId, authorizeAssignment, readAssignment, commitAssignment,
  isValidAssignmentId, authorizeReassignment, readReassignment, commitReassignment,
}, reassign) {
  // Pending is supported by the validator. Require explicit workflow configuration.
  if (initialStatus !== 'Pending') {
    throw new Error('Initial Pending assignment workflow must be explicitly enabled.');
  }

  return async (req, res, next) => {
    try {
      const actor = getUserId(req);
      if (actor === null) return reject(res, 401, 'Authentication required.');
      const id = req.params?.outageId;
      if (!(await validOutageId(id, isValidId))) {
        return reject(res, 400, 'Invalid outage identifier.');
      }

      const previousId = req.params.assignmentId;
      if (!reassign && previousId !== undefined) {
        return reject(res, 400, 'Use reassignment to replace an assignment.');
      }
      if (reassign && !(await validAssignmentId(previousId, isValidAssignmentId))) {
        return reject(res, 400, 'Invalid assignment identifier.');
      }
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          !Object.hasOwn(body, 'crew_id') || Object.keys(body).length !== 1 ||
          Object.keys(req.query ?? {}).length) {
        return reject(res, 400, 'Supply only crew_id in the request body.');
      }
      const crewId = body.crew_id;
      if (crewId == null || (await isValidCrewId(crewId)) !== true) {
        return reject(res, 400, 'Invalid crew identifier.');
      }
      const assignment = prepareCrewAssignment({ crew_id: crewId, status: initialStatus }, actor);
      if (!assignment.success) return reject(res, 400, assignment.errors.join(' '));

      const grant = reassign
        ? await authorizeReassignment(req.user, id, previousId, crewId)
        : await authorizeAssignment(req.user, id, crewId);
      if (grant?.allowed !== true || grant.scope == null) {
        return reject(res, 403, 'Access denied.');
      }
      const snapshot = reassign
        ? await readReassignment(id, previousId, crewId, grant.scope)
        : await readAssignment(id, crewId, grant.scope);
      if (snapshot?.outageExists === false) return reject(res, 404, 'Outage not found.');
      if (snapshot?.crewExists === false) return reject(res, 404, 'Crew not found.');
      if (snapshot?.outageExists !== true || snapshot.crewExists !== true ||
          typeof snapshot.duplicate !== 'boolean' || snapshot.token == null ||
          typeof snapshot.status !== 'string' || !snapshot.status.trim()) {
        throw new Error('Incomplete assignment snapshot.');
      }

      // A known rejection must go through the replacement checks and transaction.
      if (!reassign && snapshot.previous?.status === 'Rejected') {
        return reject(res, 409, 'Use reassignment for a rejected assignment.');
      }
      if (reassign) {
        const previous = snapshot.previous;
        if (!previous || previous.outageId !== id || previous.assignmentId !== previousId) {
          return reject(res, 404, 'Assignment not found for this outage.');
        }
        if (previous.status !== 'Rejected') {
          return reject(res, 400, 'Only rejected assignments can be replaced.');
        }
        if (previous.crewId == null || typeof previous.replaced !== 'boolean') {
          throw new Error('Incomplete previous assignment.');
        }
        if (previous.replaced) return reject(res, 409, 'Assignment already replaced.');
        if (String(previous.crewId) === String(crewId)) {
          return reject(res, 400, 'Select a different replacement crew.');
        }
      }

      const duplicate = () => reject(res, 409, 'Active assignment already exists.');
      if (snapshot.duplicate) return duplicate();
      const change = prepareStatusChange(snapshot.status, 'Crew Assigned', actor);
      if (!change.success) return reject(res, 400, change.errors.join(' '));

      const outcome = reassign
        ? await commitReassignment(id, previousId, snapshot.token, assignment.data, change.data, grant.scope)
        : await commitAssignment(id, snapshot.token, assignment.data, change.data, grant.scope);
      if (outcome === 'duplicate') return duplicate();
      if (outcome === 'conflict') return reject(res, 409, 'Assignment state changed. Refresh and retry.');
      if (outcome !== 'committed') throw new Error('Assignment was not confirmed.');

      return res.status(201).json({
        success: true,
        message: reassign ? 'Crew reassigned.' : 'Crew assigned.',
        data: { crew_id: crewId, status: initialStatus },
      });
    } catch (error) {
      next(error);
    }
  };
}

const validAssignmentId = async (id, isValidAssignmentId) =>
  typeof id === 'string' && id.trim() !== '' && (await isValidAssignmentId(id)) === true;

export const acceptCrewAssignmentController = ({
  isValidId, isValidAssignmentId, authorizeAcceptance, readAcceptance, commitAcceptance,
}) => async (req, res, next) => {
  try {
    const actor = getUserId(req);
    if (actor === null) return reject(res, 401, 'Authentication required.');
    const { outageId, assignmentId } = req.params ?? {};
    if (!(await validOutageId(outageId, isValidId))) {
      return reject(res, 400, 'Invalid outage identifier.');
    }
    if (!(await validAssignmentId(assignmentId, isValidAssignmentId))) {
      return reject(res, 400, 'Invalid assignment identifier.');
    }
    if (req.body != null || Object.keys(req.query ?? {}).length) {
      return reject(res, 400, 'No body or query parameters expected.');
    }

    const grant = await authorizeAcceptance(req.user, outageId, assignmentId);
    if (grant?.allowed !== true || grant.scope == null) {
      return reject(res, 403, 'Access denied.');
    }
    const assignment = await readAcceptance(outageId, assignmentId, grant.scope);
    // Never reveal an assignment belonging to a different outage.
    if (!assignment || assignment.outageId !== outageId || assignment.assignmentId !== assignmentId) {
      return reject(res, 404, 'Assignment not found for this outage.');
    }
    if (assignment.status === 'Accepted') return reject(res, 409, 'Assignment already accepted.');
    const acceptance = prepareCrewAcceptance(assignment.status, actor);
    if (!acceptance.success) return reject(res, 400, acceptance.errors.join(' '));
    if (assignment.token == null) throw new Error('Missing assignment revision.');

    // Acceptance changes only the assignment. Starting field response is separate.
    const outcome = await commitAcceptance(
      outageId, assignmentId, assignment.token, acceptance.data, grant.scope
    );
    if (outcome === 'duplicate' || outcome === 'conflict') {
      return reject(res, 409, 'Assignment changed. Refresh before retrying.');
    }
    if (outcome !== 'committed') throw new Error('Acceptance was not confirmed.');
    return res.status(200).json({
      success: true, message: 'Assignment accepted.', data: { status: acceptance.data.to_status },
    });
  } catch (error) {
    next(error);
  }
};

export const rejectCrewAssignmentController = ({
  isValidId, isValidAssignmentId, authorizeRejection, readRejection, commitRejection,
}) => async (req, res, next) => {
  try {
    const actor = getUserId(req);
    if (actor === null) return reject(res, 401, 'Authentication required.');
    const { outageId, assignmentId } = req.params ?? {};
    if (!(await validOutageId(outageId, isValidId))) {
      return reject(res, 400, 'Invalid outage identifier.');
    }
    if (!(await validAssignmentId(assignmentId, isValidAssignmentId))) {
      return reject(res, 400, 'Invalid assignment identifier.');
    }
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some(key => key !== 'rejection_reason') ||
        Object.keys(req.query ?? {}).length) {
      return reject(res, 400, 'Supply only rejection_reason in the request body.');
    }

    const grant = await authorizeRejection(req.user, outageId, assignmentId);
    if (grant?.allowed !== true || grant.scope == null) {
      return reject(res, 403, 'Access denied.');
    }
    const assignment = await readRejection(outageId, assignmentId, grant.scope);
    if (!assignment || assignment.outageId !== outageId || assignment.assignmentId !== assignmentId) {
      return reject(res, 404, 'Assignment not found for this outage.');
    }
    if (assignment.status === 'Rejected') return reject(res, 409, 'Assignment already rejected.');
    const rejection = prepareCrewRejection(assignment.status, actor, body.rejection_reason);
    if (!rejection.success) return reject(res, 400, rejection.errors.join(' '));

    // The approved active-assignment policy must decide whether coverage remains.
    if (assignment.token == null || typeof assignment.returnToAwaitingCrew !== 'boolean') {
      throw new Error('Missing revision or assignment policy decision.');
    }
    let outageChange = null;
    if (assignment.returnToAwaitingCrew) {
      if (assignment.outageStatus !== 'Crew Assigned') {
        return reject(res, 400, 'Only a crew-assigned outage can return to Awaiting Crew.');
      }
      const change = prepareStatusChange(assignment.outageStatus, 'Awaiting Crew', actor);
      if (!change.success) return reject(res, 400, change.errors.join(' '));
      outageChange = change.data;
    }

    const outcome = await commitRejection(
      outageId, assignmentId, assignment.token, rejection.data, outageChange, grant.scope
    );
    if (outcome === 'duplicate' || outcome === 'conflict') {
      return reject(res, 409, 'Assignment changed. Refresh before retrying.');
    }
    if (outcome !== 'committed') throw new Error('Rejection was not confirmed.');
    return res.status(200).json({
      success: true, message: 'Assignment rejected.', data: { status: rejection.data.to_status },
    });
  } catch (error) {
    next(error);
  }
};
