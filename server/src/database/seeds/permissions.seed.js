import { In } from 'typeorm';
import db from '../../config/data-source.js';
import { permissions } from '../../config/permissions.js';
import Role from '../entities/role.entity.js';
import Permission from '../entities/permission.entity.js';
import RolePermission from '../entities/role-permission.entity.js';
import { seedRoles } from './roles.seed.js';

class MetadataConflict extends Error {}

async function insertMissing(manager, entity, rows) {
  const result = await manager.createQueryBuilder()
    .insert().into(entity).values(rows)
    .orIgnore().returning('*').updateEntity(false).execute();
  return result.raw.length;
}

export function seedPermissions(manager) {
  return manager.transaction(async tx => {
    const roles = await seedRoles(tx);
    const names = [...roles.inserted, ...roles.existing];
    const storedRoles = await tx.findBy(Role, { role_name: In(names) });
    const roleIds = new Map(storedRoles.map(role => [role.role_name, role.role_id]));

    const records = permissions.map(({ roles, ...metadata }) => metadata);
    const inserted = await insertMissing(tx, Permission, records);
    const stored = await tx.find(Permission, {
      where: { permission_key: In(permissions.map(row => row.permission_key)) },
      lock: { mode: 'pessimistic_read' },
    });
    const byKey = new Map(stored.map(row => [row.permission_key, row]));
    const conflicts = permissions.filter(row => {
      const existing = byKey.get(row.permission_key);
      return existing?.module !== row.module || existing.description !== row.description;
    });
    if (conflicts.length) {
      throw new MetadataConflict('Conflicting permission metadata: ' +
        conflicts.map(row => row.permission_key).join(', '));
    }

    const grants = permissions.flatMap(row => row.roles.map(name => {
      const role_id = roleIds.get(name);
      if (!role_id) throw new Error('Missing baseline role: ' + name);
      return { role_id, permission_id: byKey.get(row.permission_key).permission_id };
    }));
    const mappings = await insertMissing(tx, RolePermission, grants);
    return { roles: roles.inserted.length, permissions: inserted, mappings };
  });
}

if (import.meta.main) {
  try {
    await db.initialize();
    console.log('Inserted baseline rows', await seedPermissions(db.manager));
  } catch (error) {
    console.error('Permission seeding failed.', error instanceof MetadataConflict
      ? error.message : error.code ?? error.name);
    process.exitCode = 1;
  } finally {
    if (db.isInitialized) await db.destroy();
  }
}
