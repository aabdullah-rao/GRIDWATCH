import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import db from '../src/config/data-source.js';
import { isolatedPostgres } from './helpers/isolated-postgres.js';
import { CreateAuditLogs1797897600000 } from '../src/database/proposals/1797897600000-CreateAuditLogs.js';
import { writeAudit } from '../src/services/audit.service.js';
import { createPersistOutage } from '../src/modules/outages/persistence/outage-registration.js';
import { authorizeRegistration } from '../src/services/outage-authorization.service.js';

test('audit rejects untrusted actions, invalid targets and nontransactional writes', async () => {
  const event = { actorId: '1', action: 'users.create', userId: '2' };
  await assert.rejects(writeAudit({}, event), TypeError);
  for (const change of [{ action: 'unknown' }, { actorId: 1 }, { userId: '01' }, { outageId: '2', userId: null }]) {
    await assert.rejects(writeAudit({ queryRunner: { isTransactionActive: true } }, { ...event, ...change }),
      /Invalid transactional audit/);
  }
});

test('registration and permission revocation serialize on independent connections', { timeout: 180000 }, async t => {
  // Committed grant fixtures must be visible to both sessions. The whole cluster is disposable.
  await isolatedPostgres(async options => {
    const source = new DataSource({ ...db.options, ...options, username: options.user, extra: options });
    const guard = async manager => {
      const [row] = await manager.query('SELECT current_database() db, inet_server_port() port');
      assert.deepEqual(row, { db: 'gridwatch_migration_test', port: options.port });
    };
    await source.initialize();
    try {
      await guard(source);
      await source.runMigrations();
      const proposal = new CreateAuditLogs1797897600000();
      await source.transaction(m => proposal.up(m.queryRunner));
      const { role_id } = await source.manager.save('Role', { role_name: 'Consumer-Service Agent' });
      const { user_id } = await source.manager.save('User', { role_id, full_name: 'Fixture',
        email: randomUUID() + '@example.invalid', password_hash: 'unusable' });
      const { permission_id } = await source.manager.save('Permission', {
        permission_key: 'outages.create', module: 'outages', description: 'Test',
      });
      const pair = { role_id, permission_id };
      await source.manager.insert('RolePermission', { ...pair });
      const report = { outage_type: 'unplanned', description: 'Private details', priority: 'high',
        severity: 'major', reported_by: user_id };
      const revoke = async manager => {
        await guard(manager);
        await manager.query("SET LOCAL lock_timeout = '350ms'");
        return manager.delete('RolePermission', pair);
      };
      const register = createPersistOutage(authorizeRegistration, source, writeAudit);

      await t.test('registration first holds the permission lock through the audit insert', async () => {
        const persist = createPersistOutage(authorizeRegistration, source, async (manager, event) => {
          await assert.rejects(source.transaction(revoke), { code: '55P03' });
          return writeAudit(manager, { ...event, description: report.description });
        });
        const result = await persist(report);
        const rows = await source.query('SELECT * FROM audit_logs');
        assert.equal(rows.length, 1);
        assert.equal(rows[0].target_id, result.outage_id);
        assert.equal(rows[0].actor_id, user_id);
        assert.equal(rows[0].action, 'outages.create');
        assert.equal(JSON.stringify(rows).includes(report.description), false);
      });

      await t.test('a revocation already holding the row prevents a stale registration', async () => {
        const runner = source.createQueryRunner();
        await runner.startTransaction();
        try {
          assert.equal((await revoke(runner.manager)).affected, 1);
          const pending = createPersistOutage(async (manager, id, data) => {
            await manager.query("SET LOCAL lock_timeout = '350ms'");
            return authorizeRegistration(manager, id, data);
          }, source, writeAudit);
          await assert.rejects(pending(report), { code: '55P03' });
          await runner.commitTransaction();
          await assert.rejects(register(report), { status: 403 });
        } finally {
          if (runner.isTransactionActive) await runner.rollbackTransaction();
          await runner.release();
        }
        assert.equal(await source.manager.count('Outage'), 1);
        assert.equal(await source.manager.count('OutageStatusHistory'), 1);
        assert.equal((await source.query('SELECT * FROM audit_logs')).length, 1);
      });

      await t.test('a real audit table failure rolls back outage and initial history', async () => {
        await source.manager.insert('RolePermission', { ...pair });
        await source.transaction(m => proposal.down(m.queryRunner));
        await assert.rejects(register(report), { code: '42P01' });
        assert.equal(await source.manager.count('Outage'), 1);
        assert.equal(await source.manager.count('OutageStatusHistory'), 1);
      });
    } finally {
      await source.destroy();
    }
  });
});
