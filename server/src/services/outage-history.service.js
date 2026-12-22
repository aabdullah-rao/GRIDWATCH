import { directoryAccess } from './outage-authorization.service.js';
import { isValidId } from '../utils/id.js';
import { requireAssignmentMember, requireOutageOwner } from './record-authorization.service.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { createReadHistory } from '../modules/outages/persistence/outage-status-history.js';
import { createReadAssignmentHistory } from '../modules/outages/persistence/crew-assignment-history.js';
import { createReadDiagnosisHistory } from '../modules/outages/persistence/diagnosis-history.js';

const sections = new Map([
  ['status-history', createReadHistory],
  ['assignment-history', createReadAssignmentHistory],
  ['diagnosis-history', createReadDiagnosisHistory],
]);

// Only a trusted disclosure policy may enumerate rows, fields and eligible statuses.
// Resolve once inside Hadia's REPEATABLE READ callback. Never cache across requests.
export function historyAccess(actor, section, target, disclose, dataSource) {
  const factory = sections.get(section);
  const { outageId, assignmentId } = target ?? {};
  const nested = section === 'diagnosis-history';
  const status = section === 'status-history';
  const admin = status && actor?.role?.role_name === 'Administrator';
  const role = admin ? 'Administrator' : status ? 'Consumer-Service Agent' : 'Field Technician';
  const keys = status ? ['outages.read'] : ['outages.read', 'assignments.read'];
  const userId = actor?.user_id;
  const scope = Symbol(section);
  const allowed = factory && typeof disclose === 'function' && isValidId(userId) &&
    isValidId(outageId) && (nested ? isValidId(assignmentId) : assignmentId === undefined) &&
    actor.role?.role_name === role && Array.isArray(actor.permissions) &&
    keys.every(key => actor.permissions.includes(key));
  if (!allowed) throw Object.assign(new Error('Access denied.'), { status: 403 });

  const authorize = (user, id, assignment) =>
    user === actor && id === outageId && assignment === assignmentId
      ? { allowed: true, scope, project: rows => rows } : null;

  const directory = admin ? directoryAccess(actor, undefined, outageId) : null;
  const approvals = new WeakMap();
  async function resolve(manager, token) {
    if (token !== scope) return null;
    if (directory) {
      // Resolve the same unarchived, explicitly listed parent in the history snapshot.
      const detail = directory.authorizeDetail(actor, outageId);
      if (!detail) return null;
      const ids = await directory.resolveOutageIds(manager, detail.scope);
      if (!ids?.includes(outageId)) return ids;
    } else {
      for (const key of keys) {
        if (!await hasRoleGrant(manager, userId, key, role)) return null;
      }
      if (status) await requireOutageOwner(manager, { user_id: userId }, outageId);
    }
    const grant = await checkDisclosure(manager);
    if (!grant) return null;
    approvals.set(manager, grant);
    return [outageId];
  }

  async function approve(manager, token, id, kind, assignment) {
    if (token !== scope || id !== outageId || section !== kind || assignment !== assignmentId) return null;
    return approvals.get(manager);
  }

  async function checkDisclosure(manager) {
    const grant = await disclose(manager, { userId, section, outageId, assignmentId });
    if (grant?.complete !== true || grant.outageId !== outageId || grant.section !== section) return null;
    if (!status) {
      const ids = nested ? [assignmentId] : grant.assignmentIds;
      if (!Array.isArray(ids) || !ids.length || !Array.from(ids).every(isValidId)) return null;
      for (const current of new Set(ids)) {
        await requireAssignmentMember(manager, { user_id: userId },
          { outageId, assignmentId: current }, grant.allowedStatuses);
      }
      // The nested persistence query also binds every diagnosis to both parents.
    }
    return grant;
  }
  const read = factory(resolve, approve, dataSource);
  return { authorize, read };
}
