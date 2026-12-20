import { IsNull } from 'typeorm';
import User from '../database/entities/user.entity.js';
import Outage from '../database/entities/outage.entity.js';
import CrewMembership from '../database/entities/crew-membership.entity.js';
import CrewAssignment from '../database/entities/crew-assignment.entity.js';
import OutageDiagnosis from '../database/entities/outage-diagnosis.entity.js';
import { isValidId } from '../utils/id.js';

const statuses = new Set(['Pending', 'Accepted', 'Rejected', 'Withdrawn', 'Completed']);

function deny(status = 403) {
  const message = {
    400: 'Invalid identifier or date.',
    401: 'Authentication required.',
    403: 'Permission denied.',
    404: 'Resource not found.',
  }[status];
  throw Object.assign(new Error(message), { status });
}

function checkIds(...ids) {
  if (!ids.every(isValidId)) deny(400);
}

// actor must be req.user from authenticate. Recheck the account on this manager.
async function activeActor(manager, actor, technician = false) {
  const user_id = actor?.user_id;
  if (!isValidId(user_id)) deny(401);
  const account = await manager.findOne(User, {
    select: { user_id: true, role: { role_name: true } },
    relations: { role: true },
    where: { user_id, account_status: 'active', is_active: true, archived_at: IsNull() },
  });
  if (!account) deny(401);
  if (technician && account.role?.role_name !== 'Field Technician') deny();
  return user_id;
}

async function currentOutage(manager, outageId) {
  const outage = await manager.findOne(Outage, {
    select: { outage_id: true, reported_by: true, restoration_submitted_by: true },
    where: { outage_id: outageId, archived_at: IsNull() },
  });
  if (!outage) deny(404);
  return outage;
}

export async function requireOutageOwner(manager, actor, outageId) {
  checkIds(outageId);
  const userId = await activeActor(manager, actor);
  const outage = await currentOutage(manager, outageId);
  if (outage.reported_by !== userId) deny();
  return { outageId };
}

// This establishes separation only, never reviewer authority.
export async function requireIndependentReviewer(manager, actor, outageId) {
  checkIds(outageId);
  const userId = await activeActor(manager, actor);
  const { restoration_submitted_by: submitter } = await currentOutage(manager, outageId);
  if (!isValidId(submitter) || submitter === userId) deny();
  return { outageId };
}

function effectiveMemberships(manager, crewId, businessDate) {
  // Date override is for trusted tests only. Use one business day for both bounds.
  if (businessDate !== undefined) {
    if (typeof businessDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(businessDate) ||
        businessDate.startsWith('0000') || !Number.isFinite(Date.parse(businessDate)) ||
        new Date(businessDate).toISOString().slice(0, 10) !== businessDate) deny(400);
  }
  const day = businessDate === undefined
    ? "(statement_timestamp() AT TIME ZONE 'Asia/Karachi')::date"
    : 'CAST(:businessDate AS date)';
  return manager.createQueryBuilder(CrewMembership, 'm')
    .where('m.crew_id = :crewId', { crewId })
    .andWhere('m.valid_from <= ' + day, { businessDate })
    .andWhere('(m.valid_to IS NULL OR m.valid_to >= ' + day + ')');
}

async function membership(manager, userId, crewId, businessDate, leaderOnly) {
  const rows = await effectiveMemberships(manager, crewId, businessDate)
    .innerJoin('m.crew', 'crew', 'crew.is_active = true')
    .innerJoin('m.technician', 'tech')
    .select('m.crew_membership_id', 'membershipId')
    .addSelect('m.technician_id', 'technicianId')
    .addSelect('m.is_crew_leader', 'leader')
    .addSelect('tech.employment_status', 'employment')
    .andWhere(leaderOnly
      ? '(m.technician_id = :userId OR m.is_crew_leader = true)'
      : 'm.technician_id = :userId', { userId })
    .limit(2)
    .getRawMany();
  // Count all effective leader records, including conflicting stale designations.
  if (rows.length !== 1 || rows[0].technicianId !== userId ||
      rows[0].employment !== 'active' || (leaderOnly && !rows[0].leader)) deny();
  return { crewId, membershipId: rows[0].membershipId };
}

export async function requireActiveCrewMember(manager, actor, crewId, businessDate) {
  checkIds(crewId);
  return membership(manager, await activeActor(manager, actor, true), crewId, businessDate, false);
}

export async function requireCrewLeader(manager, actor, crewId, businessDate) {
  checkIds(crewId);
  return membership(manager, await activeActor(manager, actor, true), crewId, businessDate, true);
}

export async function requireAssignmentMember(manager, actor, target, allowedStatuses, businessDate) {
  const { outageId, assignmentId } = target ?? {};
  checkIds(outageId, assignmentId);
  if (!Array.isArray(allowedStatuses) || !allowedStatuses.length ||
      !allowedStatuses.every(status => statuses.has(status))) deny();
  const userId = await activeActor(manager, actor, true);
  await currentOutage(manager, outageId);
  const assignment = await manager.findOne(CrewAssignment, {
    select: { crew_id: true, assignment_status: true },
    where: { crew_assignment_id: assignmentId, outage_id: outageId },
  });
  if (!assignment) deny(404);
  if (!allowedStatuses.includes(assignment.assignment_status)) deny();
  const member = await membership(manager, userId, assignment.crew_id, businessDate, false);
  return { outageId, assignmentId, ...member, status: assignment.assignment_status };
}

export async function requireAssignmentDiagnosis(manager, actor, target, allowedStatuses, businessDate) {
  const diagnosisId = target?.diagnosisId;
  checkIds(diagnosisId);
  const context = await requireAssignmentMember(manager, actor, target, allowedStatuses, businessDate);
  // Repair activity is stored on the diagnosis. Both independent FKs must match.
  const found = await manager.existsBy(OutageDiagnosis, {
    diagnosis_id: diagnosisId, outage_id: context.outageId, crew_assignment_id: context.assignmentId,
  });
  if (!found) deny(404);
  return { ...context, diagnosisId };
}
