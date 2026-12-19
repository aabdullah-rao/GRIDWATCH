import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { seedRootCauseCategories } from '../src/database/seeds/root-cause-categories.seed.js';
import db from '../src/config/data-source.js';

const target = 'gridwatch_migration_test';

test('diagnosis and root cause integrity', async t => {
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
    const { user_id: recorded_by } = await insert('users', {
      role_id, full_name: 'Recorder', email: code() + '@example.invalid', password_hash: 'unusable',
    });
    const newOutage = () => insert('outages', {
      outage_reference: randomUUID(), outage_type: 'unplanned', reported_by: user_id,
      description: 'Test outage', priority: 'high', severity: 'major', current_status: 'Response In Progress',
    });
    const { outage_id } = await newOutage();
    const other = await newOutage();
    const { crew_id } = await insert('crews', { crew_code: code(), crew_name: 'Test crew' });
    const { crew_assignment_id } = await insert('crew_assignments', {
      outage_id, crew_id, assigned_by: user_id, assignment_status: 'Accepted',
    });

    const category_name = code();
    const category = await insert('root_cause_categories', { category_name, description: null });
    const { root_cause_category_id } = category;
    await t.test('generated category identity, active default and nullable description', () => {
      assert.match(root_cause_category_id, /^[1-9]\d*$/);
      assert.equal(category.is_active, true);
      assert.equal(category.description, null);
    });
    await reject('duplicate category name', '23505', () => insert('root_cause_categories', { category_name }));
    await t.test('repeated seeding preserves existing IDs, inactive status and custom descriptions', async () => {
      const names = [
        'Equipment Failure', 'Overloading', 'Weather Conditions', 'Vegetation Interference',
        'External Damage', 'Protection System Fault', 'Planned Maintenance', 'Unknown', 'Other',
      ];
      const read = () => query(`SELECT * FROM root_cause_categories
        WHERE category_name = ANY($1::text[]) ORDER BY category_name`, [names]);
      const original = await read();
      const existing = new Set(original.map(row => row.category_name));
      const first = await seedRootCauseCategories(runner.manager);
      assert.deepEqual(first.inserted, names.filter(name => !existing.has(name)));
      const seeded = await read();
      assert.deepEqual(seeded.map(row => row.category_name).sort(), [...names].sort());
      assert.deepEqual(seeded.filter(row => existing.has(row.category_name)), original);
      for (const row of seeded) {
        if (!existing.has(row.category_name)) assert.ok(row.description?.trim());
      }
      const custom = randomUUID();
      await query('UPDATE root_cause_categories SET is_active = false, description = $1 WHERE category_name = $2',
        [custom, names[0]]);
      const before = await read();
      const inactive = before.find(row => row.category_name === names[0]);
      assert.equal(inactive.is_active, false);
      assert.equal(inactive.description, custom);
      assert.deepEqual(await seedRootCauseCategories(runner.manager), { inserted: [], existing: names });
      assert.deepEqual(await read(), before);
    });

    const diagnose = fields => insert('outage_diagnoses', {
      outage_id, recorded_by, diagnosis_details: 'Cable insulation damaged', ...fields,
    });
    // This outage has no assignment, so only the diagnosis protects it from deletion.
    const minimal = await diagnose({ outage_id: other.outage_id });
    await t.test('diagnosis identity, transaction timestamp and nullable fields', async () => {
      assert.match(minimal.diagnosis_id, /^[1-9]\d*$/);
      assert.equal(minimal.outage_id, other.outage_id);
      assert.equal(minimal.recorded_by, recorded_by);
      const [clock] = await query('SELECT now() AS time');
      assert.deepEqual(minimal.diagnosed_at, clock.time);
      for (const key of ['crew_assignment_id', 'root_cause_category_id', 'fault_category',
        'repair_activity', 'arrived_at', 'repair_started_at', 'repair_completed_at']) {
        assert.equal(minimal[key], null);
      }
    });
    const start = new Date('2026-01-01T10:00:00Z');
    const end = new Date('2026-01-01T11:00:00Z');
    const linked = { crew_assignment_id, root_cause_category_id, repair_started_at: start };
    const first = await diagnose({ ...linked, repair_completed_at: start });
    const second = await diagnose({ ...linked, repair_completed_at: end });
    await t.test('multiple diagnoses on one assignment with equal or later completion', async () => {
      assert.deepEqual(first.repair_completed_at, first.repair_started_at);
      assert.ok(second.repair_completed_at > second.repair_started_at);
      assert.notEqual(first.diagnosis_id, second.diagnosis_id);
      assert.deepEqual(await query(`SELECT * FROM outage_diagnoses WHERE outage_id = $1
        AND crew_assignment_id = $2 ORDER BY diagnosis_id`, [outage_id, crew_assignment_id]), [first, second]);
    });
    const [{ missing }] = await query(`SELECT greatest(
      (SELECT max(user_id) FROM users), (SELECT max(outage_id) FROM outages),
      (SELECT max(crew_assignment_id) FROM crew_assignments),
      (SELECT max(root_cause_category_id) FROM root_cause_categories),
      (SELECT max(diagnosis_id) FROM outage_diagnoses)
    ) + 1 AS missing`);
    await reject('explicit category identity', '428C9', () =>
      insert('root_cause_categories', { category_name: code(), root_cause_category_id: missing }));
    await reject('explicit diagnosis identity', '428C9', () => diagnose({ diagnosis_id: missing }));
    for (const key of ['outage_id', 'crew_assignment_id', 'recorded_by', 'root_cause_category_id']) {
      await reject('unknown ' + key, '23503', () => diagnose({ [key]: missing }));
    }
    await reject('completion before start on insert', '23514', () =>
      diagnose({ repair_started_at: end, repair_completed_at: start }));
    await reject('completion before start on update', '23514', () =>
      query('UPDATE outage_diagnoses SET repair_started_at = $1 WHERE diagnosis_id = $2', [end, first.diagnosis_id]));
    for (const [table, key, id] of [
      ['outages', 'outage_id', other.outage_id],
      ['crew_assignments', 'crew_assignment_id', crew_assignment_id],
      ['users', 'user_id', recorded_by],
      ['root_cause_categories', 'root_cause_category_id', root_cause_category_id],
    ]) {
      await reject('diagnosis protects referenced ' + table, '23503', () =>
        query(`DELETE FROM ${table} WHERE ${key} = $1`, [id]));
    }

    const snapshot = async () => ({
      outage: (await query('SELECT * FROM outages WHERE outage_id = $1', [outage_id]))[0],
      diagnoses: await query('SELECT * FROM outage_diagnoses WHERE outage_id = $1 ORDER BY diagnosis_id', [outage_id]),
      history: await query(`SELECT * FROM outage_status_history WHERE outage_id = $1
        ORDER BY outage_status_history_id`, [outage_id]),
    });
    await t.test('diagnosis, restoration approval, status and history roll back on dependent failure', async () => {
      const before = await snapshot();
      await query('SAVEPOINT restoration');
      try {
        const diagnosis = await diagnose({ ...linked, repair_completed_at: end, repair_activity: 'Replaced cable' });
        const pending = 'Pending Restoration Approval';
        await query('UPDATE outages SET current_status = $1, restoration_submitted_by = $2 WHERE outage_id = $3',
          [pending, recorded_by, outage_id]);
        const submission = await insert('outage_status_history', {
          outage_id, from_status: before.outage.current_status, to_status: pending, changed_by: recorded_by,
        });
        const submitted = await snapshot();
        assert.deepEqual(submitted.diagnoses, [...before.diagnoses, diagnosis]);
        assert.equal(submitted.outage.current_status, pending);
        assert.deepEqual(submitted.history, [submission]);
        await query(`UPDATE outages SET current_status = 'Restored', restoration_approved_by = $1,
          restoration_approved_at = now(), actual_restoration_at = $2 WHERE outage_id = $3`,
          [user_id, end, outage_id]);
        const approval = await insert('outage_status_history', {
          outage_id, from_status: pending, to_status: 'Restored', changed_by: user_id,
        });
        const approved = await snapshot();
        assert.equal(approved.outage.current_status, 'Restored');
        assert.equal(approved.outage.restoration_approved_by, user_id);
        assert.ok(approved.outage.restoration_approved_at instanceof Date);
        assert.deepEqual(approved.outage.actual_restoration_at, end);
        assert.deepEqual(approved.history, [submission, approval]);
        await assert.rejects(insert('outage_status_history', {
          outage_id, from_status: 'Restored', to_status: 'Closed', changed_by: missing,
        }), { code: '23503' });
      } finally {
        await query('ROLLBACK TO SAVEPOINT restoration');
        await query('RELEASE SAVEPOINT restoration');
      }
      assert.deepEqual(await snapshot(), before);
    });
  } finally {
    try {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
    } finally {
      await runner.release();
    }
  }
});
