import dataSource from '../../config/data-source.js';

const categories = [
  ['Equipment Failure', 'A component such as a transformer, cable or switch failed in service.'],
  ['Overloading', 'Demand exceeded the operating capacity of a circuit or equipment.'],
  ['Weather Conditions', 'Lightning, wind, flooding or other weather disrupted supply.'],
  ['Vegetation Interference', 'Trees or other vegetation contacted or damaged network equipment.'],
  ['External Damage', 'Excavation, vehicle impact or other external activity damaged infrastructure.'],
  ['Protection System Fault', 'A relay, breaker or other protection device operated incorrectly.'],
  ['Planned Maintenance', 'Supply was interrupted intentionally for scheduled work.'],
  ['Unknown', 'The cause has not yet been determined.'],
  ['Other', 'The cause is known but falls outside the listed categories.'],
];

export async function seedRootCauseCategories(manager) {
  const names = categories.map(([name]) => name);
  const rows = await manager.query(
    `INSERT INTO root_cause_categories (category_name, description)
     SELECT * FROM unnest($1::text[], $2::text[])
     ON CONFLICT (category_name) DO NOTHING
     RETURNING category_name`,
    [names, categories.map(([, description]) => description)],
  );
  const added = new Set(rows.map(row => row.category_name));
  return {
    inserted: names.filter(name => added.has(name)),
    existing: names.filter(name => !added.has(name)),
  };
}

async function main() {
  try {
    await dataSource.initialize();
    const { inserted, existing } = await seedRootCauseCategories(dataSource.manager);
    console.log(`Inserted (${inserted.length}): ${inserted.join(', ') || 'none'}`);
    console.log(`Already existing (${existing.length}): ${existing.join(', ') || 'none'}`);
  } finally {
    if (dataSource.isInitialized) await dataSource.destroy();
  }
}

if (import.meta.main) {
  main().catch(error => {
    console.error('Root cause category seeding failed.', error.code ?? error.name);
    process.exitCode = 1;
  });
}
