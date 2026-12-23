import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import db from '../src/config/data-source.js';
import { seedPermissions } from '../src/database/seeds/permissions.seed.js';
import { createFirstAdmin } from '../src/services/provisioning.service.js';
import { verifyCredentials } from '../src/services/auth.service.js';
import { isolatedPostgres } from './helpers/isolated-postgres.js';

test('temporary grants support first Administrator creation, duplicate refusal and revocation', async () => {
  await isolatedPostgres(async options => {
    db.setOptions({ ...options, username: options.user, extra: options, ssl: false });
    await db.initialize();
    try {
      const [connection] = await db.query('SELECT current_database() AS db, inet_server_port() AS port');
      assert.deepEqual(connection, { db: 'gridwatch_migration_test', port: options.port });
      await db.runMigrations();
      await seedPermissions(db.manager);
      await db.query(`
        CREATE ROLE gridwatch_provisioner NOLOGIN;
        GRANT USAGE ON SCHEMA public TO gridwatch_provisioner;
        GRANT SELECT ON roles, role_permissions, permissions TO gridwatch_provisioner;
        GRANT UPDATE (created_at) ON roles, role_permissions TO gridwatch_provisioner;
        GRANT UPDATE (description) ON permissions TO gridwatch_provisioner;
        GRANT SELECT (role_id, user_id, account_status, is_active, created_at, updated_at),
          INSERT ON users TO gridwatch_provisioner;
      `);
      const input = { full_name: 'Test Operator', email: 'operator@example.test', password: randomUUID() };
      const runner = db.createQueryRunner();
      try {
        await runner.query('SET ROLE gridwatch_provisioner');
        await assert.rejects(runner.query('SELECT password_hash FROM users'), { code: '42501' });
        const user = await createFirstAdmin(runner.manager, input);
        assert.equal(user.role.role_name, 'Administrator');
        await assert.rejects(createFirstAdmin(runner.manager, { ...input, email: 'second@example.test' }),
          /Administrator account already exists/);
      } finally {
        await runner.query('RESET ROLE');
        await runner.release();
      }
      await db.query(`
        REVOKE ALL PRIVILEGES ON users, roles, role_permissions, permissions FROM gridwatch_provisioner;
        REVOKE USAGE ON SCHEMA public FROM gridwatch_provisioner;
        DROP ROLE gridwatch_provisioner;
      `);
      assert.ok(await verifyCredentials(input.email, input.password, db.manager));
    } finally {
      await db.destroy();
    }
  });
});
