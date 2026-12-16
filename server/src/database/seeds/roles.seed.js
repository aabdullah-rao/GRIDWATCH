import dataSource from '../../config/data-source.js';

const roleNames = [
  'Consumer-Service Agent',
  'Dispatcher',
  'Field Technician',
  'Supervisor',
  'Maintenance Planner',
  'Administrator',
];

// Accept a transaction manager so tests can roll back both passes together.
export async function seedRoles(manager) {
  const rows = await manager.query(
    `INSERT INTO roles (role_name)
     SELECT unnest($1::text[])
     ON CONFLICT (role_name) DO NOTHING
     RETURNING role_name`,
    [roleNames],
  );
  const added = new Set(rows.map(row => row.role_name));
  return {
    inserted: roleNames.filter(name => added.has(name)),
    existing: roleNames.filter(name => !added.has(name)),
  };
}

async function main() {
  try {
    await dataSource.initialize();
    const { inserted, existing } = await seedRoles(dataSource.manager);
    console.log(`Inserted (${inserted.length}): ${inserted.join(', ') || 'none'}`);
    console.log(`Already existing (${existing.length}): ${existing.join(', ') || 'none'}`);
  } finally {
    if (dataSource.isInitialized) await dataSource.destroy();
  }
}

if (import.meta.main) {
  main().catch(error => {
    console.error('Role seeding failed.', error.code ?? error.name);
    process.exitCode = 1;
  });
}
