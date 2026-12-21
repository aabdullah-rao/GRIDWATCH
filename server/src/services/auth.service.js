import { randomUUID } from 'node:crypto';
import db from '../config/data-source.js';
import User from '../database/entities/user.entity.js';
import { hashPassword, isValidPassword, verifyPassword } from '../utils/password.js';
import RolePermission from '../database/entities/role-permission.entity.js';

let dummyHash;

export function validEmail(email) {
  if (typeof email !== 'string') return false;
  const address = email.trim();
  if (address.length > 254 || /[\x00-\x1f\x7f]/.test(address) || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(address)) {
    return false;
  }
  return true;
}

export function validCredentials(email, password) {
  return isValidPassword(password) && validEmail(email);
}

export async function verifyCredentials(email, password, manager = db) {
  if (!validCredentials(email, password)) return null;
  const address = email.trim();
  const user = await userWithRole(manager)
    .addSelect('u.password_hash')
    .where('u.email = :email', { email: address })
    .getOne();

  // Keep verification work comparable for known and unknown addresses.
  dummyHash ??= hashPassword(randomUUID());
  const fallback = await dummyHash;
  const matches = await verifyPassword(user?.password_hash ?? fallback, password);
  return matches ? activeProfile(user) : null;
}

function userWithRole(manager) {
  return manager.getRepository(User)
    .createQueryBuilder('u')
    .innerJoinAndSelect('u.role', 'role');
}

function activeProfile(user) {
  if (!user || user.account_status !== 'active' ||
      user.is_active !== true || user.archived_at !== null) return null;

  return {
    user_id: user.user_id,
    full_name: user.full_name,
    email: user.email,
    role: {
      role_id: user.role.role_id,
      role_name: user.role.role_name,
    },
  };
}

export async function currentUser(userId, manager = db, lock = false) {
  const query = userWithRole(manager).where('u.user_id = :userId', { userId });
  if (lock) query.setLock('pessimistic_read');
  const user = await query.getOne();
  const profile = activeProfile(user);
  return profile ? withPermissions(profile, manager, lock) : null;
}

export async function withPermissions(profile, manager = db, lock = false) {
  const roleId = profile.role.role_id;
  const query = manager.getRepository(RolePermission)
    .createQueryBuilder('mapping')
    .innerJoin('mapping.permission', 'permission')
    .select('permission.permission_key', 'key')
    .where('mapping.role_id = :roleId', { roleId })
    .orderBy('permission.permission_key', 'ASC');
  if (lock) query.setLock('pessimistic_read');
  const rows = await query.getRawMany();
  return { ...profile, permissions: rows.map(row => row.key) };
}

export async function recordLogin(userId) {
  await db.getRepository(User).update({ user_id: userId }, { last_login_at: new Date() });
}
