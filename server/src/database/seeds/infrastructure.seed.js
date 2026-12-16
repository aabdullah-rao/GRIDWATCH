import dataSource from '../../config/data-source.js';

const areas = [
  ['D-ISB-N', 'Islamabad North Gardens'],
  ['D-ISB-S', 'Islamabad South Meadows'],
];

// Each feeder is scoped to its zone, each zone to its service area.
const routes = [
  ['D-ISB-N', 'N1', 'Margalla Grove', 'F1', 'Pine Walk'],
  ['D-ISB-N', 'N2', 'Daman Orchard', 'F1', 'Cedar Lane'],
  ['D-ISB-S', 'S1', 'Rawal Vista', 'F1', 'Lake Crescent'],
  ['D-ISB-S', 'S2', 'Korang Greens', 'F1', 'Willow Court'],
];

const types = [
  ['D-TX', 'Transformer'],
  ['D-UP', 'Utility Pole'],
  ['D-CB', 'Circuit Breaker'],
];

// Decimal strings preserve the exact NUMERIC scale.
const assets = [
  ['D-ISB-01', 'Pine Transformer', 'D-TX', 'D-ISB-N', 'N1', 'F1', 'Pine Walk plaza', '250.00', 'kVA'],
  ['D-ISB-02', 'Cedar Pole', 'D-UP', 'D-ISB-N', 'N2', 'F1', 'Cedar Lane bend', null, null],
  ['D-ISB-03', 'Lake Breaker', 'D-CB', 'D-ISB-S', 'S1', 'F1', 'Lake Crescent kiosk', '630.00', 'A'],
  ['D-ISB-04', 'Willow Transformer', 'D-TX', 'D-ISB-S', 'S2', 'F1', 'Willow Court market', '400.00', 'kVA'],
  ['D-ISB-05', 'Grove Breaker', 'D-CB', 'D-ISB-N', 'N1', 'F1', 'Margalla Grove arcade', '1250.00', 'A'],
  ['D-ISB-06', 'Vista Spare Pole', 'D-UP', 'D-ISB-S', 'S1', null, 'Rawal Vista yard', null, null],
];

class SeedConflict extends Error {}

export function seedInfrastructure(manager) {
  return manager.transaction(async tx => {
    const report = {};

    // Table and column identifiers are internal constants. Bind all data values.
    async function ensure(table, key, fields) {
      const row = { ...key, ...fields };
      const columns = Object.keys(row);
      const keys = Object.keys(key);
      const params = columns.map((_, i) => '$' + (i + 1));
      const [added] = await tx.query(
        `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${params.join(', ')})
         ON CONFLICT DO NOTHING RETURNING *`,
        Object.values(row),
      );
      const where = keys.map((k, i) => k + ' = $' + (i + 1)).join(' AND ');
      const existing = added ?? (await tx.query(
        `SELECT * FROM ${table} WHERE ${where} FOR SHARE`, Object.values(key),
      ))[0];

      // A secondary unique key (e.g. type_name) can also block insertion.
      const mismatch = columns.find(k => existing?.[k] !== row[k]);
      if (!existing || mismatch) {
        const reason = existing ? mismatch : 'unique key collision';
        throw new SeedConflict(`Conflict in ${table} (${Object.values(key).join('/')}) on ${reason}`);
      }
      report[table] ??= { inserted: 0, existing: 0 };
      report[table][added ? 'inserted' : 'existing']++;
      return existing;
    }

    const areaIds = new Map();
    for (const [area_code, area_name] of areas) {
      const row = await ensure('service_areas', { area_code }, { area_name, is_active: true });
      areaIds.set(area_code, row.service_area_id);
    }
    const zoneIds = new Map();
    for (const [area, zone_code, zone_name] of routes) {
      const row = await ensure('zones', { service_area_id: areaIds.get(area), zone_code },
        { zone_name, is_active: true });
      zoneIds.set(area + '/' + zone_code, row.zone_id);
    }
    const feeders = new Map();
    for (const [area, zone, , feeder_code, feeder_name] of routes) {
      const zone_id = zoneIds.get(area + '/' + zone);
      const row = await ensure('feeders', { zone_id, feeder_code }, { feeder_name, is_active: true });
      feeders.set(zone_id + '/' + feeder_code, row);
    }
    const typeIds = new Map();
    for (const [type_code, type_name] of types) {
      const row = await ensure('asset_types', { type_code }, { type_name });
      typeIds.set(type_code, row.asset_type_id);
    }
    for (const [asset_tag, asset_name, type, area, zone, feeder, location_description,
      rated_capacity, rating_unit] of assets) {
      const zone_id = zoneIds.get(area + '/' + zone);
      const route = feeders.get(zone_id + '/' + feeder);
      if (feeder !== null && (!route || route.zone_id !== zone_id)) {
        throw new SeedConflict('Invalid feeder for ' + asset_tag);
      }
      await ensure('assets', { asset_tag }, {
        asset_name, asset_type_id: typeIds.get(type), zone_id, feeder_id: route?.feeder_id ?? null,
        location_description, rated_capacity, rating_unit, asset_status: 'active',
        created_by: null, condition_score: null, condition_label: null,
      });
    }
    return report;
  });
}

async function main() {
  try {
    await dataSource.initialize();
    console.table(await seedInfrastructure(dataSource.manager));
  } finally {
    if (dataSource.isInitialized) await dataSource.destroy();
  }
}

if (import.meta.main) {
  main().catch(error => {
    console.error('Infrastructure seed failed.', error instanceof SeedConflict ? error.message : error.code ?? error.name);
    process.exitCode = 1;
  });
}
