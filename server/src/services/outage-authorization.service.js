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
