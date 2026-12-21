import { Any, IsNull } from 'typeorm';
import User from '../database/entities/user.entity.js';
import Outage from '../database/entities/outage.entity.js';
import { isValidId } from '../utils/id.js';
import { requireOutageOwner } from './record-authorization.service.js';
import { outageOverview } from '../modules/outages/controllers/controller-helpers.js';

const agent = 'Consumer-Service Agent';

// Read on the adapter's snapshot. Hold shared locks through registration so
// account changes and permission revocation serialize with the write.
async function hasAgentGrant(manager, userId, key, lock = false) {
  if (!isValidId(userId) || !manager?.queryRunner?.isTransactionActive) return false;
  const query = manager.createQueryBuilder(User, 'u')
    .select('u.user_id')
    .innerJoin('u.role', 'r')
    .innerJoin('role_permissions', 'rp', 'rp.role_id = r.role_id')
    .innerJoin('permissions', 'p', 'p.permission_id = rp.permission_id')
    .where('u.user_id = :userId AND r.role_name = :agent AND p.permission_key = :key',
      { userId, agent, key })
    .andWhere("u.account_status = 'active' AND u.is_active AND u.archived_at IS NULL");
  if (lock) query.setLock('pessimistic_read');
  return Boolean(await query.getRawOne());
}

export function authorizeRegistration(manager, reporterId, data) {
  return data?.reported_by === reporterId &&
    hasAgentGrant(manager, reporterId, 'outages.create', true);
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
      if (token !== scope || !await hasAgentGrant(manager, user_id, 'outages.read')) return null;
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
