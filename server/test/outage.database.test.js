import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import db from '../src/config/data-source.js';

const target = 'gridwatch_migration_test';

test('outage database integrity', async t => {
  db.setOptions({ database: target });
  await db.initialize();
  t.after(() => db.destroy());
  const runner = db.createQueryRunner();
  await runner.connect();
  const query = (sql, args) => runner.query(sql, args);

  try {
    const [connection] = await query('SELECT current_database() AS db');
    assert.equal(connection.db, target, 'Refusing writes outside the disposable database');
    await runner.startTransaction();

    // Only local fixture identifiers are interpolated. Bind every value.
    async function insert(table, row) {
      const keys = Object.keys(row);
      const params = keys.map((_, i) => '$' + (i + 1));
      const [saved] = await query(
        `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${params.join(', ')}) RETURNING *`,
        Object.values(row),
      );
      return saved;
    }

    const reject = (label, code, operation) => t.test(label, async () => {
      await query('SAVEPOINT rejection');
      try {
        await assert.rejects(operation, { code });
      } finally {
        await query('ROLLBACK TO SAVEPOINT rejection');
        await query('RELEASE SAVEPOINT rejection');
      }
    });

    const code = () => randomUUID().slice(0, 24);
    const { role_id } = await insert('roles', { role_name: code() });
    const { user_id } = await insert('users', {
      role_id, full_name: 'Test reporter', email: code() + '@example.invalid', password_hash: 'unusable',
    });
    const { service_area_id } = await insert('service_areas', { area_code: code(), area_name: 'Test area' });
    const { zone_id } = await insert('zones', { service_area_id, zone_code: code(), zone_name: 'Test zone' });
    const { asset_type_id } = await insert('asset_types', {
      type_code: code(), type_name: code(), default_maintenance_interval_days: 30,
    });
    const { asset_id } = await insert('assets', {
      asset_tag: code(), asset_name: 'Test asset', asset_type_id, zone_id,
      location_description: 'Test location',
    });
    const outage = {
      outage_reference: randomUUID(), outage_type: 'unplanned', reported_by: user_id,
      description: 'Test outage', priority: 'high', severity: 'major',
    };
    const saved = await insert('outages', outage);
    const { outage_id } = saved;
    await t.test('generated outage identity and default status', () => {
      assert.match(outage_id, /^[1-9]\d*$/);
      assert.equal(saved.outage_reference, outage.outage_reference);
      assert.equal(saved.current_status, 'New');
    });

    const create = fields => insert('outages', { ...outage, outage_reference: randomUUID(), ...fields });
    await t.test('nullable restoration fields', async () => {
      const fields = {
        estimated_restoration_at: null, actual_restoration_at: null, restoration_type: null,
        restoration_submitted_by: null, restoration_approved_by: null, restoration_approved_at: null,
      };
      const row = await create(fields);
      for (const key of Object.keys(fields)) assert.equal(row[key], null);
    });

    // Derive an absent key across all referenced tables on this connection.
    const [{ missing }] = await query(`SELECT greatest(
      (SELECT max(user_id) FROM users), (SELECT max(outage_id) FROM outages),
      (SELECT max(zone_id) FROM zones), (SELECT max(asset_id) FROM assets)
    ) + 1 AS missing`);
    await reject('explicit outage identity', '428C9', () => create({ outage_id: missing }));
    await reject('duplicate outage reference', '23505', () => insert('outages', outage));
    for (const key of ['outage_type', 'priority', 'severity', 'current_status', 'restoration_type']) {
      await reject('invalid ' + key, '23514', () => create({ [key]: 'invalid' }));
    }
    for (const key of ['reported_by', 'restoration_submitted_by', 'restoration_approved_by', 'closed_by']) {
      await reject('unknown ' + key, '23503', () => create({ [key]: missing }));
    }

    const history = { outage_id, from_status: 'New', to_status: 'Reported', changed_by: user_id };
    const dependents = {
      outage_affected_zones: { outage_id, zone_id },
      outage_affected_assets: { outage_id, asset_id },
      outage_status_history: history,
    };
    for (const [table, row] of Object.entries(dependents)) {
      for (const key of ['outage_id', 'zone_id', 'asset_id', 'changed_by']) {
        if (Object.hasOwn(row, key)) {
          await reject(table + ' unknown ' + key, '23503', () => insert(table, { ...row, [key]: missing }));
        }
      }
      if (table === 'outage_status_history') continue;
      await t.test('valid ' + table, async () => {
        assert.deepEqual(await insert(table, row), { ...row, impact_notes: null });
      });
      await reject('duplicate ' + table, '23505', () => insert(table, row));
    }

    await t.test('initial and subsequent status history', async () => {
      const initial = await insert('outage_status_history', { outage_id, from_status: null, to_status: 'New' });
      assert.equal(initial.from_status, null);
      const next = await insert('outage_status_history', history);
      assert.equal(next.from_status, initial.to_status);
      assert.equal(next.to_status, 'Reported');
      assert.equal(next.changed_by, user_id);
      assert.notEqual(next.outage_status_history_id, initial.outage_status_history_id);
    });
    for (const key of ['from_status', 'to_status']) {
      await reject('invalid ' + key, '23514', () =>
        insert('outage_status_history', { ...history, [key]: 'invalid' }));
    }
    await reject('cannot delete a referenced outage', '23503', () =>
      query('DELETE FROM outages WHERE outage_id = $1', [outage_id]));

    await t.test('failed write rolls back outage, associations and history together', async () => {
      const rows = table => query(`SELECT outage_id FROM ${table} WHERE outage_id = $1`, [outage_id]);
      const tables = ['outages', ...Object.keys(dependents)];
      for (const table of tables) assert.ok((await rows(table)).length > 0, table);
      try {
        await assert.rejects(insert('outage_status_history', { ...history, to_status: 'invalid' }),
          { code: '23514' });
      } finally {
        await runner.rollbackTransaction();
      }
      for (const table of tables) assert.deepEqual(await rows(table), [], table);
    });
  } finally {
    try {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
    } finally {
      await runner.release();
    }
  }
});
