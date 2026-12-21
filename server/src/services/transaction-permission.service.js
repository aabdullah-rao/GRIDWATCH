import User from '../database/entities/user.entity.js';
import { isValidId } from '../utils/id.js';
import { isPermission } from '../config/permissions.js';

// Read on the adapter's snapshot. Hold shared locks through registration so
// account changes and permission revocation serialize with the write.
export async function hasRoleGrant(manager, userId, key, role, lock = false) {
  if (!isPermission(key) || !isValidId(userId) || !manager?.queryRunner?.isTransactionActive) return false;
  const query = manager.createQueryBuilder(User, 'u')
    .select('u.user_id')
    .innerJoin('u.role', 'r')
    .innerJoin('role_permissions', 'rp', 'rp.role_id = r.role_id')
    .innerJoin('permissions', 'p', 'p.permission_id = rp.permission_id')
    .where('u.user_id = :userId AND r.role_name = :role AND p.permission_key = :key',
      { userId, role, key })
    .andWhere("u.account_status = 'active' AND u.is_active AND u.archived_at IS NULL");
  if (lock) query.setLock('pessimistic_read');
  return Boolean(await query.getRawOne());
}
