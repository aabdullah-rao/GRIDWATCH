import { notifyDispatch } from './notification.service.js';
import { isValidId } from '../utils/id.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { requireAssignmentMember, requireCrewLeader } from './record-authorization.service.js';
import { prepareStatusChange } from '../modules/outages/services/outage-status.service.js';
import { access, deny, dispatcher, technician, hasLeader } from './assignment-access.service.js';

const grants = {
  queue: 'outages.assign_crew', assign: 'outages.assign_crew', reassign: 'outages.assign_crew',
  accept: 'assignments.accept', reject: 'assignments.reject', withdraw: 'assignments.withdraw',
};
const decisions = { accept: 'Accepted', reject: 'Rejected', withdraw: 'Withdrawn' };
const clock = () => 'clock_timestamp()';

export function dispatchAdapters(req, operation, db, audit) {
  const actor = req.user;
  const uid = actor.user_id;
  const { outageId: id, assignmentId: target } = req.params;
  const create = operation === 'assign' || operation === 'reassign';
  const responding = operation === 'accept' || operation === 'reject';
  const crew = create ? req.body?.crew_id : undefined;
  const expected = req.get('If-Match');
  if (!isValidId(id) || (target !== undefined && !isValidId(target)) ||
      !/^"[1-9]\d{0,9}(?:\.[1-9]\d{0,9})?"$/.test(expected)) deny(400);
  if (actor.role.role_name !== (responding ? technician : dispatcher)) deny();
  const scope = Symbol('dispatch');
  const authorize = (user, outageId) => user === actor && outageId === id ? { allowed: true, scope } : null;

  // The outage parent serializes first inserts, even when the assignment set is empty.
  // Lock both crews in numeric order before inspecting busy coverage across outages.
  async function inspect(m, lock) {
    const { row, areas } = await access(m, actor, id, lock ? grants[operation] : undefined);
    const previous = target && await m.findOneBy('CrewAssignment', { outage_id: id, crew_assignment_id: target });
    if (target && !previous) deny(404);
    const ids = [previous?.crew_id, crew].filter(Boolean);
    if (lock && ids.length) {
      await m.query('SELECT crew_id FROM crews WHERE crew_id=ANY($1::bigint[]) ORDER BY crew_id FOR UPDATE', [ids]);
    }
    const attempts = await m.query(`SELECT crew_assignment_id, crew_id, assignment_status, version
      FROM crew_assignments WHERE outage_id=$1 ORDER BY crew_assignment_id ${lock ? 'FOR UPDATE' : ''}`, [id]);
    const attempt = attempts.find(a => a.crew_assignment_id === target);
    if (target && attempt?.crew_id !== previous.crew_id) deny(409);
    const active = attempts.filter(a => ['Pending', 'Accepted'].includes(a.assignment_status));
    if (target && !responding) {
      const old = await m.findOneBy('Crew', { crew_id: attempt.crew_id });
      if (!areas.includes(old?.home_service_area_id)) deny();
    }
    if (lock && (responding || create)) {
      const selected = crew || attempt.crew_id;
      // Parent lock blocks membership inserts. Hold current staffing and account
      // rows through the decision, then use the shared Karachi-date checks.
      await m.query(`SELECT cm.crew_membership_id FROM crew_memberships cm
        JOIN technician_profiles p USING(technician_id) JOIN users u ON u.user_id=p.technician_id
        JOIN roles r ON r.role_id=u.role_id WHERE cm.crew_id=$1
        ORDER BY p.technician_id,cm.crew_membership_id FOR SHARE`, [selected]);
    }
    if (responding) {
      await requireAssignmentMember(m, actor, { outageId: id, assignmentId: target }, [attempt.assignment_status]);
      await requireCrewLeader(m, actor, attempt.crew_id);
    }
    const revision = row.version + (attempt ? '.' + attempt.version : '');
    if (expected !== '"' + revision + '"') deny(409);
    const status = row.current_status;
    const last = attempts.at(-1);
    if (create || operation === 'queue') {
      if (active.length || status !== (create ? 'Awaiting Crew' : 'Classified')) deny(409);
      if (create) {
        if (!await hasRoleGrant(m, uid, 'crews.read', dispatcher, lock)) deny();
        if (target && (last?.crew_assignment_id !== target || last.assignment_status !== 'Rejected')) deny(409);
        if (!target && last?.assignment_status === 'Rejected') deny(409);
        const allowed = await m.query(`SELECT c.crew_id FROM crews c JOIN service_areas s
          ON s.service_area_id=c.home_service_area_id WHERE c.crew_id=$1 AND c.is_active AND s.is_active
          AND s.service_area_id=ANY($2::bigint[]) ${lock ? 'FOR SHARE' : ''}`, [crew, areas]);
        if (!allowed.length) deny(404);
        if (!await hasLeader(m, crew)) deny(409);
        const busy = await m.query(`SELECT 1 FROM crew_assignments WHERE crew_id=$1
          AND assignment_status IN ('Pending','Accepted') LIMIT 1`, [crew]);
        if (busy.length) deny(409);
      }
    } else if (status !== 'Crew Assigned' || attempt?.assignment_status !== 'Pending') deny(409);
    const uncovered = active.length === 1;
    return { row, attempt, uncovered, revision };
  }

  const read = async (...args) => {
    if (args.at(-1) !== scope) deny();
    const { row, attempt, uncovered, revision } = await db.transaction('REPEATABLE READ', m => inspect(m, false));
    const previous = attempt && { outageId: id, assignmentId: target, crewId: attempt.crew_id,
      status: attempt.assignment_status, replaced: false };
    return create ? { outageExists: true, crewExists: true, duplicate: false, token: revision,
      status: row.current_status, previous }
      : { ...previous, token: revision, outageStatus: row.current_status, returnToAwaitingCrew: uncovered };
  };

  async function persist(revision, reason = null) {
    return db.transaction(async m => {
      const { row, attempt, uncovered, revision: live } = await inspect(m, true);
      if (revision !== live) deny(409);
      let assignmentId = target;
      const queue = operation === 'queue';
      const next = create ? 'Crew Assigned' : queue || (operation !== 'accept' && uncovered)
        ? 'Awaiting Crew' : row.current_status;
      if (next !== row.current_status && !prepareStatusChange(row.current_status, next, uid).success) deny(409);
      const update = await m.update('Outage', { outage_id: id, version: row.version },
        { current_status: next, updated_at: clock, version: () => 'version + 1' });
      if (update.affected !== 1) deny(409);
      if (create) {
        const inserted = await m.insert('CrewAssignment', { outage_id: id, crew_id: crew, assigned_by: uid,
          previous_assignment_id: target ?? null, assignment_status: 'Pending', assigned_at: clock });
        assignmentId = inserted.identifiers[0].crew_assignment_id;
      } else if (!queue) {
        const patch = operation === 'withdraw' ? { withdrawn_at: clock }
          : { responded_at: clock, acting_user_id: uid, rejection_reason: reason };
        const result = await m.update('CrewAssignment', {
          outage_id: id, crew_assignment_id: target, assignment_status: 'Pending', version: attempt.version,
        }, { ...patch, assignment_status: decisions[operation], version: () => 'version + 1' });
        if (result.affected !== 1) deny(409);
      }
      if (!queue) await m.insert('AssignmentHistory', {
        crew_assignment_id: assignmentId, from_status: create ? null : 'Pending',
        to_status: create ? 'Pending' : decisions[operation], acted_by: uid, acted_at: clock, reason,
      });
      if (next !== row.current_status) await m.insert('OutageStatusHistory', {
        outage_id: id, from_status: row.current_status, to_status: next, changed_by: uid, changed_at: clock,
      });
      const event = queue ? { action: 'outages.queue_crew', outageId: id }
        : { action: 'assignments.' + operation, assignmentId };
      if (await audit(m, { ...event, actorId: uid }) !== true) throw new Error('Audit failed.');
      if (!queue) await notifyDispatch(m,operation,assignmentId);
      return 'committed';
    });
  }

  function commit(outageId, revision, token, reason) {
    if (token !== scope || outageId !== id) deny();
    return persist(revision, reason);
  }
  return {
    initialStatus: 'Pending', isValidId, isValidCrewId: isValidId, isValidAssignmentId: isValidId,
    authorizeAssignment: authorize, authorizeReassignment: authorize, authorizeAcceptance: authorize,
    authorizeRejection: authorize, readAssignment: read, readReassignment: read, readAcceptance: read, readRejection: read,
    commitAssignment: (key, rev, data, change, token) => commit(key, rev, token),
    commitReassignment: (key, prev, rev, data, change, token) => commit(key, rev, token),
    commitAcceptance: (key, current, rev, data, token) => commit(key, rev, token),
    commitRejection: (key, current, rev, data, change, token) => commit(key, rev, token, data.rejection_reason),
    perform: reason => persist(expected.slice(1, -1), reason),
  };
}
