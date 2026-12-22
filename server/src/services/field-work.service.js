import { completeMilestone } from './sla-tracking.service.js';
import { access, deny, technician } from './assignment-access.service.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { requireAssignmentMember, requireAssignmentDiagnosis } from './record-authorization.service.js';
import { historyAccess } from './outage-history.service.js';
import { historyFields } from '../modules/outages/validators/diagnosis.validator.js';
import { isValidId } from '../utils/id.js';

const response = 'Response In Progress';
const repair = 'Repair In Progress';
const steps = {
  respond: ['Crew Assigned', 'outages.diagnose', 'assignments.start_response', response],
  diagnose: [response, 'outages.diagnose', 'diagnoses.create'],
  cause: [response, 'outages.diagnose', 'diagnoses.root_cause'],
  start: [response, 'outages.repair', 'diagnoses.start_repair', repair],
  activity: [repair, 'outages.repair', 'diagnoses.repair_activity'],
};

function linked({ outageId, assignmentId }) {
  return { outage_id: outageId, crew_assignment_id: assignmentId };
}

export async function fieldContext(m, user, target, key, lock = false) {
  if (user.role.role_name !== technician) deny();
  const { row } = await access(m, user, target.outageId, lock ? key : undefined);
  if (!lock && !await hasRoleGrant(m, user.user_id, key, technician)) deny();
  const where = linked(target);
  const found = await m.findOneBy('CrewAssignment', where);
  if (!found) deny(404);
  if (lock) {
    // Parent lock serializes membership inserts. Lock staffing and recheck
    // the nested assignment after waiting for other dispatch writers.
    await m.query('SELECT crew_id FROM crews WHERE crew_id=$1 FOR UPDATE', [found.crew_id]);
    await m.query('SELECT crew_assignment_id FROM crew_assignments WHERE crew_assignment_id=$1 FOR UPDATE',
      [target.assignmentId]);
    await m.query(`SELECT p.technician_id FROM technician_profiles p JOIN crew_memberships cm USING(technician_id)
      WHERE p.technician_id=$1 AND cm.crew_id=$2 FOR SHARE`, [user.user_id, found.crew_id]);
  }
  const assignment = lock ? await m.findOneBy('CrewAssignment', where) : found;
  if (!assignment || assignment.crew_id !== found.crew_id) deny(409);
  await requireAssignmentMember(m, user, target, [assignment.assignment_status]);
  if (assignment.assignment_status !== 'Accepted') deny(409);
  return { row, assignment };
}

// The history projection stays unchanged. Supply action IDs and revisions
// alongside it in the same ordered, authorized REPEATABLE READ snapshot.
export function fieldHistory(user, target, db) {
  let meta;
  async function disclose(m, { section, outageId, assignmentId }) {
    const { row, assignment } = await fieldContext(m, user, target, 'outages.diagnose');
    const records = await m.find('OutageDiagnosis', {
      select: { diagnosis_id: true, version: true }, where: linked(target),
      order: { diagnosed_at: 'ASC', diagnosis_id: 'ASC' },
    });
    const categories = await m.find('RootCauseCategory', {
      select: { root_cause_category_id: true, category_name: true }, where: { is_active: true },
      order: { category_name: 'ASC' },
    });
    meta = { current_status: row.current_status, revision: row.version + '.' + assignment.version,
      records, categories };
    return { complete: true, section, outageId, assignmentId, assignmentIds: [assignmentId],
      allowedStatuses: ['Accepted'], diagnosisIds: records.map(r => r.diagnosis_id), fields: historyFields };
  }
  const { authorize, read } = historyAccess(user, 'diagnosis-history', target, disclose, db);
  return { authorizeDiagnosisHistory: authorize, readDiagnosisHistory: read, historyMeta: () => meta };
}

function validateTime(value) {
  if (value == null) return;
  if (typeof value !== 'string' ||
      !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.test(value) ||
      value.startsWith('0000') || !Number.isFinite(Date.parse(value)) ||
      new Date(value.slice(0, 10) + 'T00:00:00Z').toISOString().slice(0, 10) !== value.slice(0, 10)) deny(400);
}

export function fieldAdapters(req, operation, db, audit) {
  const user = req.user;
  const uid = user.user_id;
  const target = req.params;
  const { outageId, assignmentId, diagnosisId } = target;
  const expected = req.get('If-Match');
  const [from, key, action, to] = steps[operation];
  const scope = Symbol('assigned technician');
  const grant = { allowed: true, scope };
  if (!Object.values(target).every(isValidId) || !/^"[1-9]\d{0,9}\.[1-9]\d{0,9}(?:\.[1-9]\d{0,9})?"$/.test(expected)) deny(400);
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(req.query).length ||
      Object.values(body).some(value => typeof value === 'string' && value.includes('\0'))) deny(400);
  if (operation === 'diagnose') {
    if (typeof body.fault_category !== 'string' || [...body.fault_category.trim()].length > 100) deny(400);
    validateTime(body.arrived_at);
    validateTime(body.diagnosed_at);
  }
  if (operation === 'activity') {
    validateTime(body.repair_started_at);
    validateTime(body.repair_completed_at);
  }

  async function inspect(m, lock, category) {
    const { row, assignment } = await fieldContext(m, user, target, key, lock);
    if (row.current_status !== from) deny(409);
    if (category != null) {
      if (!isValidId(category) || !await m.findOne('RootCauseCategory', {
        where: { root_cause_category_id: category, is_active: true },
        ...(lock ? { lock: { mode: 'pessimistic_read' } } : {}),
      })) deny(400);
    }
    let diagnosis;
    if (diagnosisId) {
      await requireAssignmentDiagnosis(m, user, target, ['Accepted']);
      diagnosis = await m.findOne('OutageDiagnosis', {
        where: { ...linked(target), diagnosis_id: diagnosisId },
        ...(lock ? { lock: { mode: 'pessimistic_write' } } : {}),
      });
      if (!diagnosis) deny(404);
      if (operation === 'cause' && !diagnosis.fault_category?.trim()) deny(409);
    }
    const token = row.version + '.' + assignment.version + (diagnosis ? '.' + diagnosis.version : '');
    if (expected !== '"' + token + '"') deny(409);
    return { row, diagnosis, token };
  }

  async function read() {
    return db.transaction('REPEATABLE READ', async m => {
      const { row, diagnosis, token } = await inspect(m, false);
      return { ...target, token, status: row.current_status, assignmentStatus: 'Accepted',
        assignment: { outageId, assignmentId, status: 'Accepted' },
        fault_category: diagnosis?.fault_category, diagnosis_details: diagnosis?.diagnosis_details };
    });
  }

  async function commit(token, data, capability) {
    if (capability !== scope) deny();
    return db.transaction(async m => {
      const { row, diagnosis, token: live } = await inspect(m, true, data.root_cause_category_id);
      if (token !== live) deny(409);
      const [{ now }] = await m.query('SELECT clock_timestamp() AS now');
      const result = await m.update('Outage', { outage_id: outageId, version: row.version },
        { current_status: to ?? from, updated_at: now, version: () => 'version + 1' });
      if (result.affected !== 1) deny(409);
      let event = { assignmentId };
      if (operation === 'diagnose') {
        if (Date.parse(data.diagnosed_at) > now.getTime() ||
            Date.parse(data.arrived_at) > Date.parse(data.diagnosed_at)) deny(400);
        const inserted = await m.insert('OutageDiagnosis', data);
        event = { diagnosisId: inserted.identifiers[0].diagnosis_id };
      } else if (diagnosis) {
        const patch = { version: () => 'version + 1' };
        if (operation === 'cause') patch.root_cause_category_id = data.root_cause_category_id;
        else {
          if (diagnosis.repair_completed_at || (operation === 'start' && diagnosis.repair_started_at)) deny(409);
          const start = diagnosis.repair_started_at ?? (data.repair_started_at ? new Date(data.repair_started_at) : now);
          if (start < diagnosis.diagnosed_at || start > now ||
              (data.repair_started_at && Date.parse(data.repair_started_at) !== start.getTime())) deny(400);
          patch.repair_started_at = start;
          if (operation === 'activity') {
            if (data.repair_completed_at) {
              const end = new Date(data.repair_completed_at);
              if (end < start || end > now) deny(400);
              patch.repair_completed_at = end;
            }
            const line = '[' + now.toISOString() + '] ' + data.repair_activity;
            patch.repair_activity = diagnosis.repair_activity ? diagnosis.repair_activity + '\n' + line : line;
          }
        }
        const saved = await m.update('OutageDiagnosis', { ...linked(target), diagnosis_id: diagnosisId,
          version: diagnosis.version }, patch);
        if (saved.affected !== 1) deny(409);
        event = { diagnosisId };
      }
      if (to) await m.insert('OutageStatusHistory', { outage_id: outageId, changed_by: uid,
        from_status: from, to_status: to, changed_at: now });
      if (to === response) await completeMilestone(m, outageId, 'response');
      if (await audit(m, { ...event, actorId: uid, action }) !== true) throw new Error('Audit failed.');
      return 'committed';
    });
  }

  const match = t => t.outageId === outageId && t.assignmentId === assignmentId && t.diagnosisId === diagnosisId;
  const authorize = (actor, t) => actor === user && match(t) ? grant : null;
  return {
    isValidId, isValidAssignmentId: isValidId, isValidDiagnosisId: isValidId,
    authorizeDiagnosis: (actor, id, a) => authorize(actor, { outageId: id, assignmentId: a }),
    authorizeRepair: authorize, authorizeRootCause: authorize,
    readDiagnosisContext: read, readRepairContext: read, readRootCauseContext: read,
    validateCategories: (fault, category, cap) => cap === scope && !!fault &&
      (category == null || isValidId(category)),
    commitDiagnosis: (data, token, cap) => commit(token, data, cap),
    commitRootCause: (t, category, actor, token, cap) => commit(token, { root_cause_category_id: category }, cap),
    commitRepair: (t, data, actor, token, cap) => commit(token, data, cap),
    readStatus: read,
    authorizeTransition: (actor, id, current, next) => actor === user && id === outageId && current === from && next === to,
    authorizeFieldAssignment: (actor, id, a, next) =>
      actor === user && id === outageId && a === assignmentId && next === to,
    commitStatusChange: (id, token, data, a) => {
      if (id !== outageId || a !== assignmentId || data.to_status !== to || data.from_status !== from) deny();
      return commit(token, {}, scope);
    },
  };
}
