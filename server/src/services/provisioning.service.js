import { hasRoleGrant } from './transaction-permission.service.js';
import { writeAudit } from './audit.service.js';
import env from '../config/env.js';
import db from '../config/data-source.js';
import { permissions } from '../config/permissions.js';
import Role from '../database/entities/role.entity.js';
import User from '../database/entities/user.entity.js';
import RolePermission from '../database/entities/role-permission.entity.js';
import { hashPassword } from '../utils/password.js';
import { validCredentials } from './auth.service.js';

const admin = 'Administrator';
const staff = new Set([
  'Consumer-Service Agent', 'Dispatcher', 'Field Technician', 'Supervisor', 'Maintenance Planner',
]);
export const isStaffRole = name => staff.has(name);
const fields = new Set(['full_name', 'email', 'password', 'role_name', 'employee_no', 'phone']);

export class ProvisioningError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function textField(value, max, optional = false) {
  if (optional && value == null) return null;
  if (typeof value !== 'string' || !value.isWellFormed() || !value.trim() ||
      value.includes('\0') || [...value.trim()].length > max) {
    throw new ProvisioningError(400, 'Invalid account details.');
  }
  return value.trim();
}

export function validateAccount(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !fields.has(key))) {
    throw new ProvisioningError(400, 'Invalid account fields.');
  }
  const { password, role_name } = input;
  const email = textField(input.email, 254);
  if (!validCredentials(email, password) || !password.isWellFormed() || [...password].length < 15) {
    throw new ProvisioningError(400, 'Invalid email or password format.');
  }
  if (role_name !== admin && !staff.has(role_name)) {
    throw new ProvisioningError(400, 'Invalid role.');
  }
  return {
    full_name: textField(input.full_name, 120), email, role_name,
    employee_no: textField(input.employee_no, 30, true),
    phone: textField(input.phone, 30, true),
  };
}

async function checkFirstAdmin(tx, role_id) {
  if (await tx.existsBy(User, { role_id })) {
    throw new ProvisioningError(409, 'An Administrator account already exists.');
  }
  const expected = permissions.filter(row => row.roles.includes(admin));
  const mappings = await tx.getRepository(RolePermission)
    .createQueryBuilder('mapping')
    .innerJoinAndSelect('mapping.permission', 'permission')
    .where('mapping.role_id = :role_id', { role_id })
    .setLock('pessimistic_read')
    .getMany();
  const actual = new Map(mappings.map(({ permission }) => [permission.permission_key, permission]));
  if (actual.size !== expected.length || expected.some(row => {
    const found = actual.get(row.permission_key);
    return found?.module !== row.module || found.description !== row.description;
  })) {
    throw new ProvisioningError(409, 'Administrator mappings do not match the permission catalog.');
  }
}

async function insertAccount(manager, details, password, actorId, requireAudit) {
  const { role_name, ...profile } = details;
  try {
    return await manager.transaction(async tx => {
      if (role_name === admin) {
        // All bootstrap sessions compete for the same transaction-scoped lock.
        const [lock] = await tx.query(
          "SELECT pg_try_advisory_xact_lock(hashtextextended('gridwatch.bootstrap.admin', 0)) AS acquired"
        );
        if (!lock.acquired) throw new ProvisioningError(409, 'Administrator bootstrap in progress.');
      }
      if (role_name !== admin) {
        for (const key of ['users.create', 'users.assign_role']) {
          if (!await hasRoleGrant(tx, actorId, key, admin, true)) {
            throw new ProvisioningError(403, 'Permission denied.');
          }
        }
      }
      const role = await tx.findOne(Role, {
        where: { role_name },
        lock: { mode: role_name === admin ? 'pessimistic_write' : 'pessimistic_read' },
      });
      if (!role) throw new ProvisioningError(400, 'Required role is missing.');
      if (role_name === admin) await checkFirstAdmin(tx, role.role_id);

      const result = await tx.insert(User, {
        ...profile, role_id: role.role_id, password_hash: await hashPassword(password),
        account_status: 'active', is_active: true,
      });
      if (role_name !== admin && (requireAudit || env.AUDIT_REQUIRED)) {
        await writeAudit(tx, { action: 'users.create', actorId, userId: result.identifiers[0].user_id });
      }
      return {
        user_id: result.identifiers[0].user_id, full_name: profile.full_name, email: profile.email,
        role: { role_id: role.role_id, role_name },
      };
    });
  } catch (error) {
    // PostgreSQL is authoritative even for simultaneous creates.
    if (error.code === '23505' && error.driverError?.table === 'users') {
      throw new ProvisioningError(409, 'Email or employee number already in use.');
    }
    throw error;
  }
}

export function createEmployee(input, manager = db, actorId, requireAudit = false) {
  const details = validateAccount(input);
  if (!staff.has(details.role_name)) {
    throw new ProvisioningError(403, 'Administrator provisioning is forbidden.');
  }
  return insertAccount(manager, details, input.password, actorId, requireAudit);
}

export function createFirstAdmin(manager, input) {
  const details = validateAccount({ ...input, role_name: admin });
  return insertAccount(manager, details, input.password);
}

export function logCreation(actorId, user) {
  console.info({
    event: 'account.created', actor_id: actorId, user_id: user.user_id,
    role: user.role.role_name, timestamp: new Date().toISOString(),
  });
}
