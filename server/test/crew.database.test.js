import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import db from '../src/config/data-source.js';

const target = 'gridwatch_migration_test';

test('technician and crew database integrity', async t => {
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
    const createUser = () => insert('users', {
      role_id, full_name: 'Test technician', email: code() + '@example.invalid', password_hash: 'unusable',
    });
    const { user_id } = await createUser();
    const { user_id: unprofiled } = await createUser();
    const { service_area_id } = await insert('service_areas', { area_code: code(), area_name: 'Test area' });
    const profile = await insert('technician_profiles', { technician_id: user_id, employee_code: code() });
    const { technician_id } = profile;

    await t.test('profile shares the user ID and defaults to active', () => {
      assert.equal(technician_id, user_id);
      assert.equal(profile.employment_status, 'active');
    });
    await reject('duplicate profile for one user', '23505', () =>
      insert('technician_profiles', { technician_id, employee_code: code() }));
    await reject('duplicate non-null employee code', '23505', () =>
      insert('technician_profiles', { technician_id: unprofiled, employee_code: profile.employee_code }));
    await t.test('multiple profiles can have null employee codes', async () => {
      for (let i = 0; i < 2; i++) {
        const user = await createUser();
        const row = await insert('technician_profiles', { technician_id: user.user_id, employee_code: null });
        assert.equal(row.employee_code, null);
      }
    });
    await reject('invalid employment status', '23514', () =>
      insert('technician_profiles', { technician_id: unprofiled, employment_status: 'invalid' }));

    const newCrew = fields => insert('crews', {
      crew_code: code(), crew_name: 'Test crew', home_service_area_id: service_area_id, ...fields,
    });
    const crew = await newCrew();
    const { crew_id } = crew;
    await t.test('generated crew identity and active default', () => {
      assert.match(crew_id, /^[1-9]\d*$/);
      assert.equal(crew.is_active, true);
      assert.equal(crew.home_service_area_id, service_area_id);
    });
    await reject('duplicate crew code', '23505', () => newCrew({ crew_code: crew.crew_code }));
    await t.test('crew without a home area', async () => {
      const other = await newCrew({ home_service_area_id: null });
      assert.equal(other.home_service_area_id, null);
    });

    const membership = fields => insert('crew_memberships', {
      crew_id, technician_id, valid_from: '2026-01-01', valid_to: '2026-01-31', ...fields,
    });
    const first = await membership();
    await t.test('generated membership identity and non-leader default', () => {
      assert.match(first.crew_membership_id, /^[1-9]\d*$/);
      assert.equal(first.crew_id, crew_id);
      assert.equal(first.technician_id, technician_id);
      assert.equal(first.is_crew_leader, false);
    });
    await t.test('one-day membership is valid', async () => {
      const day = await membership({ valid_from: '2026-02-10', valid_to: '2026-02-10' });
      assert.ok(day.valid_from);
      assert.deepEqual(day.valid_from, day.valid_to);
    });
    await t.test('technician rejoins the same crew for an open-ended period', async () => {
      const latest = await membership({ valid_from: '2026-03-01', valid_to: null });
      assert.equal(latest.valid_to, null);
      assert.notEqual(latest.crew_membership_id, first.crew_membership_id);
      const periods = await query(
        'SELECT * FROM crew_memberships WHERE crew_id = $1 AND technician_id = $2 ORDER BY valid_from',
        [crew_id, technician_id],
      );
      assert.equal(periods.length, 3);
      assert.deepEqual(periods[0], first);
      assert.deepEqual(periods[2], latest);
    });

    const [{ missing }] = await query(`SELECT greatest(
      (SELECT max(user_id) FROM users), (SELECT max(service_area_id) FROM service_areas),
      (SELECT max(crew_id) FROM crews), (SELECT max(crew_membership_id) FROM crew_memberships)
    ) + 1 AS missing`);
    await reject('profile without a user', '23503', () =>
      insert('technician_profiles', { technician_id: missing }));
    await reject('explicit crew identity', '428C9', () => newCrew({ crew_id: missing }));
    await reject('unknown home service area', '23503', () => newCrew({ home_service_area_id: missing }));
    await reject('explicit membership identity', '428C9', () => membership({ crew_membership_id: missing }));
    await reject('membership ends before it begins', '23514', () => membership({ valid_to: '2025-12-31' }));
    await reject('unknown crew', '23503', () => membership({ crew_id: missing }));
    await reject('unknown technician', '23503', () => membership({ technician_id: missing }));
    await reject('user account without a profile', '23503', () => membership({ technician_id: unprofiled }));

    const parents = [
      ['users', 'user_id', user_id],
      ['service_areas', 'service_area_id', service_area_id],
      ['crews', 'crew_id', crew_id],
      ['technician_profiles', 'technician_id', technician_id],
    ];
    for (const [table, key, id] of parents) {
      await reject('cannot delete referenced row in ' + table, '23503', () =>
        query(`DELETE FROM ${table} WHERE ${key} = $1`, [id]));
    }

    await t.test('failed membership write rolls back all related fixtures', async () => {
      try {
        await assert.rejects(membership({ valid_from: '2026-02-09', valid_to: '2026-02-08' }),
          { code: '23514' });
      } finally {
        await runner.rollbackTransaction();
      }
      for (const [table, key, id] of [...parents, ['crew_memberships', 'crew_id', crew_id]]) {
        assert.deepEqual(await query(`SELECT 1 FROM ${table} WHERE ${key} = $1`, [id]), [], table);
      }
    });
  } finally {
    try {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
    } finally {
      await runner.release();
    }
  }
});
