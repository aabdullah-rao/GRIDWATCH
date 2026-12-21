import { IsNull } from 'typeorm';
import { outageScopes } from '../config/outage-scopes.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { requireAssignmentMember, requireCrewLeader } from './record-authorization.service.js';
import { allowedAssignmentStatuses } from '../modules/outages/validators/crew-assignment.validator.js';
import { createReadAssignmentHistory } from '../modules/outages/persistence/crew-assignment-history.js';
import { isValidId } from '../utils/id.js';

export const dispatcher = 'Dispatcher';
export const technician = 'Field Technician';
export function deny(status = 403) {
  throw Object.assign(new Error('Assignment request denied.'), { status });
}

export async function access(m, user, id, key) {
  if (!isValidId(id)) deny(400);
  const role = user.role.role_name;
  const scope = outageScopes.get(user.user_id);
  if (![dispatcher, technician].includes(role) || !scope?.outages.includes(id)) deny();
  for (const permission of ['outages.read', 'assignments.read', ...(key ? [key] : [])]) {
    if (!await hasRoleGrant(m, user.user_id, permission, role, !!key)) deny();
  }
  const row = await m.findOne('Outage', {
    where: { outage_id: id, archived_at: IsNull() },
    select: { outage_id: true, current_status: true, version: true },
    ...(key ? { lock: { mode: 'pessimistic_write' } } : {}),
  });
  if (!row) deny(404);
  return { row, areas: scope.areas, dispatch: role === dispatcher };
}

async function eligible(check) {
  try { await check(); return true; }
  catch (error) {
    if (error.status === 403 || error.status === 401) return false;
    throw error;
  }
}

export async function memberAttempts(m, actor, ids) {
  const rows = await m.query(`SELECT a.outage_id, a.crew_assignment_id FROM crew_assignments a
    WHERE a.outage_id=ANY($1::bigint[]) AND EXISTS (SELECT 1 FROM crew_memberships cm
      WHERE cm.technician_id=$2 AND cm.crew_id=a.crew_id)`, [ids, actor.user_id]);
  const visible = [];
  for (const row of rows) {
    if (await eligible(() => requireAssignmentMember(m, actor, {
      outageId: row.outage_id, assignmentId: row.crew_assignment_id,
    }, allowedAssignmentStatuses))) visible.push(row);
  }
  return visible;
}

async function visibleAttempts(m, actor, id, context) {
  const rows = await m.query(`SELECT a.crew_assignment_id, a.assignment_status, a.version,
    a.crew_id, c.crew_name, c.crew_code, c.home_service_area_id
    FROM crew_assignments a JOIN crews c USING(crew_id)
    WHERE a.outage_id=$1 ORDER BY a.crew_assignment_id DESC`, [id]);
  if (context.dispatch) return rows.filter(r => context.areas.includes(r.home_service_area_id));
  const ids = new Set((await memberAttempts(m, actor, [id])).map(a => a.crew_assignment_id));
  if (!ids.size) deny();
  return rows.filter(r => ids.has(r.crew_assignment_id));
}

export async function hasLeader(m, crew) {
  const leaders = await m.query(`SELECT technician_id FROM crew_memberships WHERE crew_id=$1
    AND is_crew_leader AND (statement_timestamp() AT TIME ZONE 'Asia/Karachi')::date
      BETWEEN valid_from AND coalesce(valid_to, 'infinity'::date)`, [crew]);
  return leaders.length === 1 &&
    eligible(() => requireCrewLeader(m, { user_id: leaders[0].technician_id }, crew));
}

export async function assignmentPanel(m, actor, id) {
  const context = await access(m, actor, id);
  const { row, areas, dispatch } = context;
  const attempts = await visibleAttempts(m, actor, id, context);
  const crews = [];
  if (dispatch && row.current_status === 'Awaiting Crew' &&
      await hasRoleGrant(m, actor.user_id, 'outages.assign_crew', dispatcher) &&
      await hasRoleGrant(m, actor.user_id, 'crews.read', dispatcher)) {
    const candidates = await m.query(`SELECT c.crew_id,c.crew_name,c.crew_code FROM crews c
      JOIN service_areas s ON c.home_service_area_id=s.service_area_id
      WHERE c.is_active AND s.is_active AND c.home_service_area_id=ANY($1::bigint[])
      AND NOT EXISTS (SELECT 1 FROM crew_assignments a WHERE a.crew_id=c.crew_id
        AND a.assignment_status IN ('Pending','Accepted')) ORDER BY c.crew_code`, [areas]);
    for (const crew of candidates) if (await hasLeader(m, crew.crew_id)) crews.push(crew);
  }
  const pending = attempts.find(a => a.assignment_status === 'Pending');
  const leader = !dispatch && !!pending && await eligible(() => requireCrewLeader(m, actor, pending.crew_id));
  return { ...row, crews, attempts, leader };
}

export function assignmentHistory(actor, id, db) {
  const scope = Symbol('crew history');
  const readAssignmentHistory = createReadAssignmentHistory(async (m, token) => {
    if (token !== scope) deny();
    await access(m, actor, id);
    return [id];
  }, async (m, token, target, section) => {
    if (token !== scope || target !== id || section !== 'assignment-history') deny();
    const attempts = await visibleAttempts(m, actor, id, await access(m, actor, id));
    const rows = await m.query(`SELECT assignment_history_id, crew_assignment_id FROM assignment_history
      WHERE crew_assignment_id=ANY($1::bigint[])`, [attempts.map(a => a.crew_assignment_id)]);
    return { complete: true, section, outageId: id,
      historyIds: rows.map(r => r.assignment_history_id), assignmentIds: rows.map(r => r.crew_assignment_id) };
  }, db);
  return { readAssignmentHistory, authorizeAssignmentHistory: (user, target) =>
    user === actor && target === id ? { allowed: true, scope, project: rows => rows } : null };
}
