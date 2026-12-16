import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import db from '../src/config/data-source.js';

const target = 'gridwatch_migration_test';

test('infrastructure and asset registry', async t => {
  db.setOptions({ database: target });
  await db.initialize();
  t.after(() => db.destroy());
  const runner = db.createQueryRunner();
  await runner.connect();
  const query = (sql, params) => runner.query(sql, params);

  try {
    const [connection] = await query('SELECT current_database() AS db');
    assert.equal(connection.db, target, 'Refusing writes outside the disposable database');
    const counts = () => query(`SELECT
      (SELECT count(*) FROM service_areas) AS areas,
      (SELECT count(*) FROM zones) AS zones,
      (SELECT count(*) FROM feeders) AS feeders,
      (SELECT count(*) FROM asset_types) AS types,
      (SELECT count(*) FROM assets) AS assets`);
    const before = await counts();
    await runner.startTransaction();

    // Identifiers come only from the fixtures below. Bind all values separately.
    async function insert(table, row) {
      const keys = Object.keys(row);
      const params = keys.map((_, i) => `$${i + 1}`);
      const [result] = await query(
        `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${params.join(', ')}) RETURNING *`,
        Object.values(row),
      );
      return result;
    }

    const check = (label, fn) => t.test(label, async () => {
      await query('SAVEPOINT fixture');
      try {
        await fn();
      } finally {
        await query('ROLLBACK TO SAVEPOINT fixture');
        await query('RELEASE SAVEPOINT fixture');
      }
    });
    const reject = (label, code, table, row, column) =>
      check(`${label} [${code}]`, () => assert.rejects(insert(table, row), error =>
        error.code === code && error.driverError.table === table &&
        (!column || error.driverError.column === column)));

    const code = () => randomUUID().slice(0, 24);
    const area = { area_code: code(), area_name: 'Test area' };
    const { service_area_id } = await insert('service_areas', area);
    const otherArea = await insert('service_areas', { ...area, area_code: code() });
    const zone = { service_area_id, zone_code: code(), zone_name: 'Test zone' };
    const { zone_id } = await insert('zones', zone);
    const otherZone = await insert('zones', { ...zone, zone_code: code() });
    const feeder = { zone_id, feeder_code: code(), feeder_name: 'Test feeder' };
    const { feeder_id } = await insert('feeders', feeder);
    const type = { type_code: code(), type_name: code(), default_maintenance_interval_days: 1 };
    const { asset_type_id } = await insert('asset_types', type);
    const asset = {
      asset_tag: code(), asset_name: 'Test asset', asset_type_id, zone_id, feeder_id,
      location_description: 'Test location', rated_capacity: '9999999999.99',
      condition_score: '100.00',
    };
    const saved = await insert('assets', asset);

    await check('valid linked records and defaults', async () => {
      assert.equal(saved.asset_status, 'active');
      assert.equal(saved.feeder_id, feeder_id);
      assert.equal(saved.asset_type_id, asset_type_id);
      assert.equal(saved.zone_id, zone_id);
      assert.equal(otherArea.is_active, true);
    });
    await reject('duplicate area code', '23505', 'service_areas', area);
    await reject('duplicate zone within area', '23505', 'zones', zone);
    await check('same zone code across areas', async () => {
      const row = await insert('zones', { ...zone, service_area_id: otherArea.service_area_id });
      assert.equal(row.zone_code, zone.zone_code);
    });
    await reject('duplicate feeder within zone', '23505', 'feeders', feeder);
    await check('same feeder code across zones', async () => {
      const row = await insert('feeders', { ...feeder, zone_id: otherZone.zone_id });
      assert.equal(row.feeder_code, feeder.feeder_code);
    });
    await reject('duplicate type code', '23505', 'asset_types', { ...type, type_name: code() });
    await reject('duplicate type name', '23505', 'asset_types', { ...type, type_code: code() });
    for (const days of [0, -1]) {
      await reject(`interval ${days}`, '23514', 'asset_types', {
        type_code: code(), type_name: code(), default_maintenance_interval_days: days,
      });
    }
    await reject('duplicate asset tag', '23505', 'assets', asset);
    const next = { ...asset, asset_tag: code() };
    await reject('negative capacity', '23514', 'assets', { ...next, rated_capacity: '-0.01' });
    for (const score of ['-0.01', '100.01']) {
      await reject(`score ${score}`, '23514', 'assets', { ...next, condition_score: score });
    }
    await reject('invalid status', '23514', 'assets', { ...next, asset_status: 'invalid' });
    await reject('unknown area', '23503', 'zones', { ...zone, service_area_id: '-1' });
    await reject('unknown feeder zone', '23503', 'feeders', { ...feeder, zone_id: '-1' });
    for (const key of ['asset_type_id', 'zone_id', 'feeder_id', 'created_by']) {
      await reject(`unknown asset ${key}`, '23503', 'assets', { ...next, [key]: '-1' });
    }
    await reject('missing asset name', '23502', 'assets', { ...next, asset_name: null }, 'asset_name');
    await check('optional feeder and zero boundaries', async () => {
      const row = await insert('assets', {
        ...next, feeder_id: null, rated_capacity: '0.00', condition_score: '0.00',
      });
      assert.equal(row.feeder_id, null);
      assert.equal(row.condition_score, '0.00');
    });
    await check('BIGINT and NUMERIC precision', async () => {
      const [row] = await query('SELECT 9223372036854775807::bigint AS id');
      assert.equal(row.id, '9223372036854775807');
      assert.equal(typeof saved.asset_id, 'string');
      assert.equal(saved.rated_capacity, '9999999999.99');
      assert.equal(saved.condition_score, '100.00');
    });

    await runner.rollbackTransaction();
    assert.deepEqual(await counts(), before);
  } finally {
    try {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
    } finally {
      await runner.release();
    }
  }
});
