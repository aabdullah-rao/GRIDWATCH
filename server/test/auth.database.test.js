import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import db from '../src/config/data-source.js';
import Role from '../src/database/entities/role.entity.js';
import User from '../src/database/entities/user.entity.js';
import { verifyCredentials } from '../src/services/auth.service.js';
import { hashPassword } from '../src/utils/password.js';

const target = 'gridwatch_migration_test';

test('PostgreSQL authentication with transaction-scoped fixtures', async t => {
  db.setOptions({ database: target });
  await db.initialize();
  const runner = db.createQueryRunner();
  t.after(async () => {
    try {
      await runner.release();
    } finally {
      await db.destroy();
    }
  });
  await runner.connect();
  const [{ name }] = await runner.query('SELECT current_database() AS name');
  assert.equal(name, target, 'Refusing writes outside the disposable database');
  const applied = await runner.query('SELECT name FROM typeorm_migrations');
  for (const migration of db.migrations) {
    assert.ok(applied.some(row => row.name === (migration.name ?? migration.constructor.name)),
      'Missing migration: ' + (migration.name ?? migration.constructor.name));
  }

  const email = randomUUID() + '@example.test';
  const role_name = 'Auth-' + randomUUID();
  const password = randomUUID() + '\u{1F510}';
  const { manager } = runner;
  await runner.startTransaction();
  try {
    const { role_id } = await manager.save(Role, { role_name, description: 'internal' });
    const full_name = 'Authentication Fixture';
    const { user_id } = await manager.save(User, {
      email, full_name, role_id, phone: 'private', password_hash: await hashPassword(password),
    });
    const ordinary = await manager.findOneByOrFail(User, { user_id });
    assert.ok(ordinary.password_hash === undefined);

    const result = await verifyCredentials(email, password, manager);
    assert.ok(result && !('password_hash' in result));
    assert.deepEqual(result, { user_id, email, full_name, role: { role_id, role_name } });
    assert.equal(await verifyCredentials(email, randomUUID(), manager), null);
    assert.equal(await verifyCredentials(randomUUID() + '@example.test', password, manager), null);

    for (const change of [
      { account_status: 'inactive' }, { account_status: 'locked' },
      { is_active: false }, { archived_at: new Date() },
    ]) {
      await manager.update(User, { user_id }, {
        account_status: 'active', is_active: true, archived_at: null, ...change,
      });
      assert.equal(await verifyCredentials(email, password, manager), null);
    }
  } catch (error) {
    // TypeORM query errors may include bound parameters.
    if (error.name === 'QueryFailedError') throw new Error('Fixture query failed: ' + error.code);
    throw error;
  } finally {
    await runner.rollbackTransaction();
  }
  assert.equal(await manager.countBy(User, { email }), 0);
  assert.equal(await manager.countBy(Role, { role_name }), 0);
});
