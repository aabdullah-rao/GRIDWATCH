import { memberAttempts, technician } from './assignment-access.service.js';
import { outageScopes } from '../config/outage-scopes.js';
import { Any, IsNull } from 'typeorm';
import { hasRoleGrant } from './transaction-permission.service.js';
import Outage from '../database/entities/outage.entity.js';
import { isValidId } from '../utils/id.js';
import { requireOutageOwner } from './record-authorization.service.js';
import { outageOverview } from '../modules/outages/controllers/controller-helpers.js';

const agent = 'Consumer-Service Agent';

export function authorizeRegistration(manager, reporterId, data) {
  return data?.reported_by === reporterId &&
    hasRoleGrant(manager, reporterId, 'outages.create', agent, true);
}

// Request-local capability, bound to one operation and target. The approved
// visibility resolver must supply IDs on the same snapshot. Ownership can
// only narrow that set. No role receives implicit global visibility.
export function ownerOverview(actor, visibleIds, id) {
  const user_id = actor?.user_id;
  const detail = id !== undefined;
  if (!isValidId(user_id) || (detail && !isValidId(id)) ||
      actor?.role?.role_name !== agent || !Array.isArray(actor.permissions) ||
      !actor.permissions.includes('outages.read') || typeof visibleIds !== 'function') {
    throw Object.assign(new Error('Permission denied.'), { status: 403 });
  }
  const scope = Symbol('owned overview');
  const grant = {
    allowed: true, scope,
    project: detail ? outageOverview : rows => rows.map(outageOverview),
  };
  return {
    authorizeList: user => !detail && user === actor ? grant : null,
    authorizeDetail: (user, target) => detail && user === actor && target === id ? grant : null,
    async resolveOutageIds(manager, token) {
      if (token !== scope || !await hasRoleGrant(manager, user_id, 'outages.read', agent)) return null;
      const ids = await visibleIds(manager, user_id, id);
      if (!Array.isArray(ids) || !Array.from(ids).every(isValidId)) return null;
      if (!ids.length) return [];
      if (detail) {
        if (!ids.includes(id)) return [];
        try {
          await requireOutageOwner(manager, { user_id }, id);
          return [id];
        } catch (error) {
          if ([403, 404].includes(error.status)) return [];
          throw error;
        }
      }
      const rows = await manager.getRepository(Outage).find({
        select: { outage_id: true },
        where: { outage_id: Any(ids), reported_by: user_id, archived_at: IsNull() },
      });
      return rows.map(row => row.outage_id);
    },
  };
}

// Called inside the overview snapshot after checking the agent's current grant.
export async function reportedOutages(manager, userId, id) {
  const rows = await manager.getRepository(Outage).find({
    select: { outage_id: true },
    where: { reported_by: userId, archived_at: IsNull(), ...(id === undefined ? {} : { outage_id: id }) },
  });
  return rows.map(row => row.outage_id);
}

// historyAccess verifies ownership or explicit Administrator scope in this same snapshot. Only status transitions
// and timestamps are projected by the existing status history adapter.
export async function reportedStatusHistory(manager, { outageId, section }) {
  if (section !== 'status-history' || !isValidId(outageId)) return null;
  const events = await manager.find('OutageStatusHistory', {
    select: { outage_status_history_id: true }, where: { outage_id: outageId },
  });
  return { complete: true, outageId, section, historyIds: events.map(row => row.outage_status_history_id) };
}

export class OutageScopeRequired extends Error {
  status = 403;
}

export function directoryAccess(actor, visibleIds, id) {
  const role = actor.role.role_name;
  if (![technician, 'Dispatcher', 'Supervisor', 'Administrator'].includes(role)) return ownerOverview(actor, visibleIds, id);
  const ids = outageScopes.get(actor.user_id)?.outages;
  if (role === 'Administrator' && !ids?.length) throw new OutageScopeRequired();
  if (!ids?.length || !actor.permissions.includes('outages.read')) {
    throw Object.assign(new Error('Access denied.'), { status: 403 });
  }
  const scope = Symbol('assigned overview');
  const grant = { allowed: true, scope, project: id ? outageOverview : rows => rows.map(outageOverview) };
  return {
    authorizeList: user => !id && user === actor ? grant : null,
    authorizeDetail: (user, target) => user === actor && target === id ? grant : null,
    async resolveOutageIds(manager, token) {
      if (token !== scope || !await hasRoleGrant(manager, actor.user_id, 'outages.read', role)) return null;
      if (role === technician && !await hasRoleGrant(manager, actor.user_id, 'assignments.read', role)) return null;
      if (role === 'Supervisor' && !await hasRoleGrant(manager, actor.user_id, 'assignments.read', role)) return null;
      if (id && !ids.includes(id)) return [];
      const rows = await manager.find(Outage, {
        select: { outage_id: true },
        where: { outage_id: id || Any(ids), archived_at: IsNull() },
      });
      if (role === technician) {
        const attempts = await memberAttempts(manager, actor, rows.map(row => row.outage_id));
        return [...new Set(attempts.map(a => a.outage_id))];
      }
      return rows.map(row => row.outage_id);
    },
  };
}
