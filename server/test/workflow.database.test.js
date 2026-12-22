import assert from 'node:assert/strict';
import test from 'node:test';
import { DataSource } from 'typeorm';
import config from '../src/config/data-source.js';
import { isolatedPostgres } from './helpers/isolated-postgres.js';

const entities = [
  ['outages', 'outage_id', 'description'],
  ['crew_assignments', 'crew_assignment_id', 'assignment_status'],
  ['outage_diagnoses', 'diagnosis_id', 'diagnosis_details'],
];
const predecessor = 'FK_7fd152509ec24c7df241b4c5813';
const diagnosis = 'FK_fdb522dfe9b260790a9f441c4c6';
const original = 'FK_6db94bc40307ed388cf70efabde';
const correction = 'CorrectOutageWorkflowSchema1797776587441';

test('outage workflow on a disposable PostgreSQL cluster', { timeout: 180000 }, async t => {
  await isolatedPostgres(async options => {
    const base = { ...config.options, ...options, username: options.user,
      extra: options, synchronize: false, dropSchema: false, migrationsRun: false };
    const current = new DataSource(base);
    let db;
    await current.initialize();
    const query = (sql, params) => db.query(sql, params);
    const guard = async source => {
      const [row] = await source.query('SELECT current_database() AS db, inet_server_port() AS port');
      assert.deepEqual(row, { db: 'gridwatch_migration_test', port: options.port });
    };
    try {
      await guard(current);
      const migrations = [...current.migrations].sort((a, b) => Number(a.name.slice(-13)) - Number(b.name.slice(-13)));
      const six = migrations.filter(m => Number(m.name.slice(-13)) < 1797776587441);
      assert.equal(six.length, 6);
      assert.equal(migrations[6].name, correction);
      // Keep the version 7 rollback independent of every later migration.
      db = new DataSource({ ...base, migrations: migrations.slice(0, 7).map(m => m.constructor) });
      await db.initialize();
      await guard(db);
      const legacy = new DataSource({ ...base, migrations: six.map(m => m.constructor) });
      await legacy.initialize();
      try {
        await guard(legacy);
        assert.equal((await legacy.runMigrations()).length, 6);
      } finally {
        await legacy.destroy();
      }

      async function insert(table, fields) {
        const placeholders = Object.keys(fields).map((_, i) => '$' + (i + 1));
        const [row] = await query(`INSERT INTO ${table} (${Object.keys(fields)})
          VALUES (${placeholders}) RETURNING *`, Object.values(fields));
        return row;
      }
      const { role_id } = await insert('roles', { role_name: 'Fixture' });
      const { user_id } = await insert('users', { role_id, full_name: 'Test user',
        email: 'workflow@example.invalid', password_hash: 'unused' });
      const { crew_id } = await insert('crews', { crew_code: 'A', crew_name: 'Crew A' });
      const outage = outage_reference => insert('outages', { outage_reference, reported_by: user_id,
        outage_type: 'unplanned', description: 'Cable', priority: 'high', severity: 'major' });
      const first = await outage('A');
      const other = await outage('B');
      const { outage_id } = first;
      const assign = fields => insert('crew_assignments', { outage_id, crew_id, assigned_by: user_id, ...fields });
      const diagnose = fields => insert('outage_diagnoses', { outage_id, recorded_by: user_id,
        diagnosis_details: 'Check cable', ...fields });
      const { crew_assignment_id } = await assign();
      const { diagnosis_id } = await diagnose({ crew_assignment_id });
      const snapshot = () => Promise.all(entities.map(([table, key]) =>
        query(`SELECT * FROM ${table} ORDER BY ${key}`)));
      const before = await snapshot();
      const catalog = () => query(`SELECT conname AS name, pg_get_constraintdef(oid) AS definition
        FROM pg_constraint WHERE conrelid IN ('outages'::regclass, 'crew_assignments'::regclass,
        'outage_diagnoses'::regclass) AND convalidated ORDER BY conname`);
      const old = await catalog();
      assert.ok(old.some(c => c.name === original &&
        c.definition === 'FOREIGN KEY (crew_assignment_id) REFERENCES crew_assignments(crew_assignment_id)'));
      const apply = async () => {
        assert.deepEqual((await db.runMigrations()).map(m => m.name), [correction]);
        assert.deepEqual(await snapshot(), before.map((rows, i) => rows.map(row => ({
          ...row, version: 1, ...(i === 1 ? { previous_assignment_id: null } : {}),
        }))));
        const constraints = await catalog();
        for (const name of [predecessor, diagnosis, 'UQ_180ab8d843214274fe342e0d821',
          'CHK_6ea1c8d9f3650f9525ed03f901', 'CHK_c6671f43c82b33b38a8ffa2304',
          'CHK_3dab51f1726c3339ed93b2b002', 'CHK_96f5539c6fa9bdc451449f5387']) {
          assert.ok(constraints.some(c => c.name === name), name);
        }
        assert.ok(!constraints.some(c => c.name === original));
        assert.deepEqual((await db.driver.createSchemaBuilder().log()).upQueries, []);
      };
      await t.test('inconsistent legacy diagnosis rolls back the entire upgrade', async () => {
        const invalid = await diagnose({ outage_id: other.outage_id, crew_assignment_id });
        const inconsistent = await snapshot();
        await assert.rejects(db.runMigrations({ transaction: 'all' }), {
          code: '23503', constraint: diagnosis,
        });
        assert.deepEqual(await snapshot(), inconsistent);
        assert.deepEqual(await catalog(), old);
        assert.equal((await query('SELECT * FROM typeorm_migrations')).length, 6);
        await query('DELETE FROM outage_diagnoses WHERE diagnosis_id = $1', [invalid.diagnosis_id]);
        assert.deepEqual(await snapshot(), before);
      });
      await t.test('upgrade populated migration 6 schema', apply);
      await t.test('revert only migration 7 and restore all original rows and constraints', async () => {
        await guard(db);
        assert.equal((await query('SELECT name FROM typeorm_migrations ORDER BY id DESC LIMIT 1'))[0].name, correction);
        await db.undoLastMigration();
        assert.equal((await query('SELECT * FROM typeorm_migrations')).length, 6);
        assert.deepEqual(await catalog(), old);
        assert.deepEqual(await snapshot(), before);
        assert.deepEqual(await query("SELECT 1 FROM pg_indexes WHERE indexname = 'IDX_b4e432f0e344de07a4e9e229a3'"), []);
      });
      await t.test('reapply migration 7 and verify rows, constraints and schema alignment', apply);

      await t.test('upgrade migration 7 through shift handover without changing workflow records', async () => {
        const later = [
          'CreateAuditLogs1797897600000', 'RestorationHistory1797984000000',
          'WorkOrders1798070400000', 'AssetInspections1798156800000',
          'PreventiveMaintenance1798243200000', 'Notifications1798329600000',
          'EmployeeRegistration1798416000000',
          'SafetyPermits1798502400000', 'Inventory1798588800000', 'SlaTracking1798675200000', 'ShiftHandover1798761600000',
        ];
        const rows = await snapshot();
        const constraints = await catalog();
        assert.deepEqual((await current.runMigrations()).map(m => m.name), later);
        const history = await query('SELECT name FROM typeorm_migrations ORDER BY id');
        assert.deepEqual(history.map(row => row.name), migrations.map(m => m.name));
        assert.equal(await current.showMigrations(), false);
        assert.deepEqual(await query('SELECT * FROM employee_registration_requests'), []);
        assert.deepEqual(await query('SELECT * FROM safety_permits'), []);
        assert.deepEqual(await query('SELECT * FROM material_transactions'), []);
        assert.deepEqual(await snapshot(), rows);
        assert.deepEqual(await catalog(), constraints);
        assert.deepEqual((await current.driver.createSchemaBuilder().log()).upQueries, []);
      });

      const reject = (label, constraint, operation, code = '23503') =>
        t.test(label, () => assert.rejects(operation, { code, ...(constraint && { constraint }) }));
      const next = id => assign({ previous_assignment_id: id });
      const root = await assign();
      const middle = await next(root.crew_assignment_id);
      const leaf = await next(middle.crew_assignment_id);
      await t.test('initial assignment and two same-outage reassignments', () => {
        assert.equal(root.previous_assignment_id, null);
        assert.equal(middle.previous_assignment_id, root.crew_assignment_id);
        assert.equal(leaf.previous_assignment_id, middle.crew_assignment_id);
      });
      await reject('missing predecessor', predecessor, () => next(-1));
      await reject('cross-outage predecessor', predecessor, () =>
        assign({ outage_id: other.outage_id, previous_assignment_id: root.crew_assignment_id }));
      await reject('direct self-reference', 'CHK_6ea1c8d9f3650f9525ed03f901', () =>
        query('UPDATE crew_assignments SET previous_assignment_id = crew_assignment_id WHERE crew_assignment_id = $1',
          [root.crew_assignment_id]), '23514');
      await reject('delete referenced predecessor', predecessor, () =>
        query('DELETE FROM crew_assignments WHERE crew_assignment_id = $1', [root.crew_assignment_id]));
      for (const row of [root, leaf]) {
        await reject('move linked assignment ' + row.crew_assignment_id, predecessor, () =>
          query('UPDATE crew_assignments SET outage_id = $1 WHERE crew_assignment_id = $2',
            [other.outage_id, row.crew_assignment_id]));
      }

      const linked = await diagnose({ crew_assignment_id });
      await t.test('same-outage and unassigned diagnoses', async () => {
        assert.equal(linked.crew_assignment_id, crew_assignment_id);
        assert.equal((await diagnose({})).crew_assignment_id, null);
      });
      await reject('cross-outage diagnosis', diagnosis, () => diagnose({ outage_id: other.outage_id, crew_assignment_id }));
      await reject('missing assignment', diagnosis, () => diagnose({ crew_assignment_id: -1 }));
      await reject('missing outage without assignment', 'FK_8447d391ce78a84f620b677d23a', () =>
        diagnose({ outage_id: -1 }));
      await reject('move linked diagnosis', diagnosis, () =>
        query('UPDATE outage_diagnoses SET outage_id = $1 WHERE diagnosis_id = $2', [other.outage_id, diagnosis_id]));
      await reject('move diagnosed assignment', diagnosis, () =>
        query('UPDATE crew_assignments SET outage_id = $1 WHERE crew_assignment_id = $2',
          [other.outage_id, crew_assignment_id]));
      await reject('repair completion before start', null, () =>
        diagnose({ repair_started_at: '2026-01-02', repair_completed_at: '2026-01-01' }), '23514');

      const fresh = [await outage('C'), root, linked];
      for (const [i, [table, key, field]] of entities.entries()) {
        const row = fresh[i];
        const set = value => query(`UPDATE ${table} SET version = $1 WHERE ${key} = $2 RETURNING version`,
          [value, row[key]]);
        await t.test(table + ' default and positive version', async () => {
          assert.equal(row.version, 1);
          assert.equal((await set(5))[0][0].version, 5);
        });
        for (const value of [0, -1, null]) {
          await reject(table + ' rejects version ' + value, null, () => set(value), value === null ? '23502' : '23514');
        }
        await t.test(table + ' atomic increment and stale write', async () => {
          const update = () => query(`UPDATE ${table} SET version = version + 1
            WHERE ${key} = $1 AND version = $2 RETURNING version`, [row[key], 5]);
          assert.deepEqual(await update(), [[{ version: 6 }], 1]);
          assert.deepEqual(await update(), [[], 0]);
        });
        await t.test(table + ' competing committed writers', { timeout: 30000 }, async () => {
          const id = before[i][0][key];
          const writers = [db.createQueryRunner(), db.createQueryRunner()];
          const values = table === 'crew_assignments' ? ['Accepted', 'Withdrawn'] : ['Alpha', 'Beta'];
          const read = `SELECT version, ${field} AS payload, pg_backend_pid() AS pid FROM ${table} WHERE ${key} = $1`;
          try {
            for (const runner of writers) await runner.connect();
            // Both autocommit reads must finish before either write is dispatched.
            const seen = await Promise.all(writers.map(async r => (await r.query(read, [id]))[0]));
            assert.notEqual(seen[0].pid, seen[1].pid);
            assert.deepEqual(seen.map(r => r.version), [1, 1]);
            const results = await Promise.allSettled(writers.map((r, j) =>
              r.query(`UPDATE ${table} SET ${field} = $1, version = version + 1
                WHERE ${key} = $2 AND version = $3 RETURNING version`, [values[j], id, seen[j].version], true)));
            const counts = results.map(result => {
              if (result.status === 'rejected') throw result.reason;
              return result.value.affected;
            });
            assert.deepEqual([...counts].sort(), [0, 1]);
            const [final] = await query(read, [id]);
            assert.equal(final.version, 2);
            assert.equal(final.payload, values[counts.indexOf(1)]);
          } finally {
            await Promise.all(writers.map(r => r.release()));
          }
        });
      }
    } finally {
      try { if (db?.isInitialized) await db.destroy(); } finally { await current.destroy(); }
    }
  });
});
