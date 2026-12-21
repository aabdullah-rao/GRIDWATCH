import { IsNull } from 'typeorm';
import db from '../config/data-source.js';
import { permissions } from '../config/permissions.js';
import User from '../database/entities/user.entity.js';
import Role from '../database/entities/role.entity.js';
import { isValidId } from '../utils/id.js';
import { currentUser, validEmail } from './auth.service.js';
import { ProvisioningError } from './provisioning.service.js';

const admin = 'Administrator';
const names = new Set(permissions.flatMap(row => row.roles));
const statuses = ['active', 'inactive', 'locked'];
const profile = { full_name: 120, email: 254, employee_no: 30, phone: 30 };
const fail = (status, message) => { throw new ProvisioningError(status, message); };
const invalid = () => fail(400, 'Invalid employee request.');
const forbidden = () => fail(403, 'Permission denied.');

function positive(value, fallback, maximum) {
  if (value === undefined) return fallback;
  if (!isValidId(value) || Number(value) > maximum) invalid();
  return Number(value);
}

function directory(tx) {
  return tx.createQueryBuilder(User, 'u').innerJoin('u.role', 'r')
    .select(['u.user_id', 'u.full_name', 'u.email', 'u.phone', 'u.employee_no',
      'u.is_active', 'u.account_status', 'u.role_id', 'r.role_name'])
    .addSelect('u.xmin::text', 'revision')
    .where('u.archived_at IS NULL');
}

function project(row) {
  return {
    user_id: row.u_user_id, full_name: row.u_full_name, email: row.u_email,
    employee_no: row.u_employee_no, phone: row.u_phone,
    is_active: row.u_is_active, account_status: row.u_account_status,
    role: { role_id: row.u_role_id, role_name: row.r_role_name }, revision: row.revision,
  };
}

async function detail(tx, id, lock = false) {
  if (!isValidId(id)) invalid();
  const query = directory(tx).andWhere('u.user_id = :id', { id });
  if (lock) {
    // Lock the base row first. A joined role can change while waiting, so
    // resolve it on a fresh READ COMMITTED snapshot after acquiring the lock.
    const target = await tx.findOne(User, {
      select: { user_id: true }, where: { user_id: id, archived_at: IsNull() },
      lock: { mode: 'pessimistic_write' },
    });
    if (!target) fail(404, 'Employee not found.');
  }
  const row = await query.getRawOne();
  if (!row) fail(404, 'Employee not found.');
  return project(row);
}

export function employeeDetails(id) {
  return detail(db.manager, id);
}

export async function listEmployees(filters) {
  const { search = '', role, status } = filters;
  if (Object.keys(filters).some(k => !['search', 'role', 'status', 'page', 'limit'].includes(k)) ||
      typeof search !== 'string' || search.length > 254 || search.includes('\0') ||
      (role !== undefined && !names.has(role)) || (status !== undefined && !statuses.includes(status))) invalid();
  const page = positive(filters.page, 1, 1000000);
  const limit = positive(filters.limit, 20, 100);
  return db.transaction('REPEATABLE READ', async tx => {
    const query = directory(tx);
    if (role) query.andWhere('r.role_name = :role', { role });
    if (status === 'locked') query.andWhere("u.account_status = 'locked'");
    if (status === 'active') query.andWhere("u.is_active AND u.account_status = 'active'");
    if (status === 'inactive') query.andWhere("u.account_status <> 'locked' AND (NOT u.is_active OR u.account_status = 'inactive')");
    if (search.trim()) {
      const pattern = '%' + search.trim().replace(/[\\%_]/g, '\\$&') + '%';
      query.andWhere('(u.full_name ILIKE :pattern OR u.email ILIKE :pattern OR u.employee_no ILIKE :pattern)', { pattern });
    }
    const total = await query.getCount();
    const rows = await query.orderBy('u.full_name', 'ASC').addOrderBy('u.user_id', 'ASC')
      .offset((page - 1) * limit).limit(limit).getRawMany();
    const roles = await tx.find(Role, { select: { role_name: true }, order: { role_name: 'ASC' } });
    return {
      data: { users: rows.map(project), roles: roles.map(r => r.role_name).filter(name => names.has(name)) },
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  });
}

function changes(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      typeof body.revision !== 'string' || !/^\d{1,10}$/.test(body.revision)) invalid();
  const patch = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === 'revision') continue;
    if (key === 'role_name') {
      if (value === admin) forbidden();
      if (!names.has(value)) invalid();
      patch.role_name = value;
    } else if (key === 'is_active') {
      if (typeof value !== 'boolean') invalid();
      patch.is_active = value;
      patch.account_status = value ? 'active' : 'inactive';
    } else if (Object.hasOwn(profile, key)) {
      if (value === null && ['phone', 'employee_no'].includes(key)) {
        patch[key] = null;
        continue;
      }
      if (typeof value !== 'string' || !value.isWellFormed() || value.includes('\0') ||
          !value.trim() || [...value.trim()].length > profile[key]) invalid();
      patch[key] = value.trim();
      if (key === 'email' && !validEmail(patch.email)) invalid();
    } else invalid();
  }
  if (!Object.keys(patch).length) invalid();
  return patch;
}

export async function updateEmployee(actor, id, body, writeAudit) {
  if (!isValidId(id)) invalid();
  const patch = changes(body);
  const roleName = patch.role_name;
  const actions = [];
  if (roleName) actions.push('users.assign_role');
  if (Object.keys(patch).some(key => key !== 'role_name')) actions.push('users.update');
  try {
    return await db.transaction(async tx => {
      const user = await currentUser(actor.user_id, tx, true);
      if (!user || user.role.role_name !== admin ||
          ['users.read', ...actions].some(key => !user.permissions.includes(key))) forbidden();
      if (id === user.user_id) forbidden();
      const current = await detail(tx, id, true);
      // Administrator lifecycle belongs to a separate approved recovery procedure.
      if (!names.has(current.role.role_name) || current.role.role_name === admin) forbidden();
      if (current.revision !== body.revision) fail(409, 'Employee changed. Reopen the record before saving.');
      if (patch.is_active !== undefined && current.account_status === 'locked') {
        fail(409, 'Locked accounts cannot be activated or deactivated.');
      }
      if (roleName) {
        const role = await tx.findOne(Role, { where: { role_name: roleName }, lock: { mode: 'pessimistic_read' } });
        if (!role) invalid();
        patch.role_id = role.role_id;
        delete patch.role_name;
      }
      await tx.update(User, { user_id: id, archived_at: IsNull() }, patch);
      for (const action of actions) {
        const event = { action, actorId: actor.user_id, userId: id, occurredAt: new Date().toISOString() };
        if (await writeAudit(tx, event) !== true) throw new Error('Employee audit failed.');
      }
      return detail(tx, id);
    });
  } catch (error) {
    if (error.driverError?.table === 'users' && error.code === '23505') {
      fail(409, 'Email or employee number already in use.');
    }
    if (['40001', '40P01'].includes(error.code)) fail(409, 'Concurrent change. Reload and try again.');
    throw error;
  }
}
