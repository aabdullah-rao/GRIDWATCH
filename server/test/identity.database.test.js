import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import db from '../src/config/data-source.js';
import { seedRoles } from '../src/database/seeds/roles.seed.js';

const target = 'gridwatch_migration_test';
const names = [
  'Consumer-Service Agent', 'Dispatcher', 'Field Technician',
  'Supervisor', 'Maintenance Planner', 'Administrator',
];

test('identity constraints and role seeding', async t => {
  // This test runs in its own Node process. Never use the configured default.
  db.setOptions({ database: target });
  await db.initialize();
  t.after(() => db.destroy());
  const runner = db.createQueryRunner();
  await runner.connect();
  const query = (sql, args) => runner.query(sql, args);

  try {
    const [connection] = await query('SELECT current_database() AS db');
    assert.equal(connection.db, target, 'Refusing writes outside the disposable database');
    const counts = () => query(`SELECT
      (SELECT count(*) FROM roles) AS roles,
      (SELECT count(*) FROM permissions) AS permissions,
      (SELECT count(*) FROM role_permissions) AS pairs,
      (SELECT count(*) FROM users) AS users`);
    const before = await counts();
    await runner.startTransaction();

    await t.test('two seeder passes preserve existing roles and IDs', async () => {
      const read = () => query(
        'SELECT * FROM roles WHERE role_name = ANY($1::text[]) ORDER BY role_name', [names],
      );
      const original = await read();
      const existing = new Set(original.map(row => row.role_name));
      const first = await seedRoles(runner.manager);
      assert.deepEqual(first.existing, names.filter(name => existing.has(name)));
      assert.deepEqual(first.inserted, names.filter(name => !existing.has(name)));
      const seeded = await read();
      assert.deepEqual(seeded.map(row => row.role_name).sort(), [...names].sort());
      assert.deepEqual(seeded.filter(row => existing.has(row.role_name)), original);
      const second = await seedRoles(runner.manager);
      assert.deepEqual(second, { inserted: [], existing: names });
      assert.deepEqual(await read(), seeded);
      assert.equal(BigInt((await counts())[0].roles), BigInt(before[0].roles) + BigInt(first.inserted.length));
      t.diagnostic(`Inserted / existing: first ${first.inserted.length}/${first.existing.length}, second 0/6`);
    });

    // Recover from each expected PostgreSQL error without committing any fixtures.
    const rejects = (label, code, sql, args = [], column) => t.test(label, async () => {
      await query('SAVEPOINT rejection');
      try {
        await assert.rejects(query(sql, args), error =>
          error.code === code && (!column || error.driverError.column === column));
      } finally {
        await query('ROLLBACK TO SAVEPOINT rejection');
        await query('RELEASE SAVEPOINT rejection');
      }
    });

    const key = randomUUID();
    const [{ role_id }] = await query('SELECT role_id FROM roles WHERE role_name = $1', [names[0]]);
    const permission = "INSERT INTO permissions (permission_key, module, description) VALUES ($1, 'test', 'temporary')";
    const [{ permission_id }] = await query(permission + ' RETURNING permission_id', [key]);
    const pair = 'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)';
    await rejects('duplicate role name', '23505',
      'INSERT INTO roles (role_name) VALUES ($1)', [names[0]]);
    await rejects('duplicate permission key', '23505', permission, [key]);
    await rejects('duplicate role-permission pair', '23505',
      pair + ', ($1, $2)', [role_id, permission_id]);
    await rejects('unknown role in pair', '23503', pair, ['-1', permission_id]);
    await rejects('unknown permission in pair', '23503', pair, [role_id, '-1']);

    const email = key + '@example.invalid';
    const user = `INSERT INTO users (role_id, full_name, email, password_hash, account_status)
      VALUES ($1, 'Test', $2, 'unusable', $3)`;
    await rejects('unknown user role', '23503', user, ['-1', email, 'active']);
    await rejects('duplicate email', '23505',
      user + ", ($1, 'Test', $2, 'unusable', $3)", [role_id, email, 'active']);
    await rejects('invalid account status', '23514', user, [role_id, email, 'invalid']);
    await rejects('missing role name', '23502',
      'INSERT INTO roles DEFAULT VALUES', [], 'role_name');
    await rejects('missing permission description', '23502',
      "INSERT INTO permissions (permission_key, module) VALUES ($1, 'test')", [randomUUID()], 'description');
    await rejects('missing permission ID', '23502',
      'INSERT INTO role_permissions (role_id) VALUES ($1)', [role_id], 'permission_id');
    await rejects('missing password hash', '23502',
      "INSERT INTO users (role_id, full_name, email) VALUES ($1, 'Test', $2)", [role_id, email], 'password_hash');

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
