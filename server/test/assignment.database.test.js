import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import db from '../src/config/data-source.js';

const target = 'gridwatch_migration_test';

test('crew assignment database integrity', async t => {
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
    // Separate accounts isolate each foreign key when testing user deletion.
    async function user() {
      const row = await insert('users', {
        role_id, full_name: 'Assignment fixture', email: code() + '@example.invalid', password_hash: 'unusable',
      });
      return row.user_id;
    }
    const reporter = await user();
    const assigned_by = await user();
    const acting_user_id = await user();
    const acted_by = await user();
    const { outage_id } = await insert('outages', {
      outage_reference: randomUUID(), outage_type: 'unplanned', reported_by: reporter,
      description: 'Test outage', priority: 'high', severity: 'major', current_status: 'Crew Assigned',
    });
    const { crew_id } = await insert('crews', { crew_code: code(), crew_name: 'Test crew' });
    const assign = fields => insert('crew_assignments', { outage_id, crew_id, assigned_by, ...fields });
    const first = await assign();
    const { crew_assignment_id } = first;
    const history = fields => insert('assignment_history', {
      crew_assignment_id, from_status: 'Pending', to_status: 'Accepted', acted_by, ...fields,
    });

    await t.test('generated identity, pending default and optional fields', () => {
      assert.match(crew_assignment_id, /^[1-9]\d*$/);
      assert.equal(first.outage_id, outage_id);
      assert.equal(first.crew_id, crew_id);
      assert.equal(first.assignment_status, 'Pending');
      for (const key of ['acting_user_id', 'responded_at', 'withdrawn_at', 'completed_at', 'rejection_reason']) {
        assert.equal(first[key], null);
      }
    });
    const reason = 'Crew unavailable';
    for (const assignment_status of ['Pending', 'Accepted', 'Rejected', 'Withdrawn', 'Completed']) {
      await t.test('accepts assignment status ' + assignment_status, async () => {
        const rejection_reason = assignment_status === 'Rejected' ? reason : null;
        const row = await assign({ assignment_status, rejection_reason, acting_user_id });
        assert.equal(row.assignment_status, assignment_status);
        assert.equal(row.rejection_reason, rejection_reason);
        assert.equal(row.acting_user_id, acting_user_id);
      });
    }
    await reject('invalid assignment status', '23514', () => assign({ assignment_status: 'Unknown' }));
    for (const rejection_reason of [null, '', '   ']) {
      await reject('invalid rejection reason ' + JSON.stringify(rejection_reason), '23514', () =>
        assign({ assignment_status: 'Rejected', rejection_reason }));
    }
    const rejectAssignment = value => query(
      `UPDATE crew_assignments SET assignment_status = 'Rejected', rejection_reason = $2
       WHERE crew_assignment_id = $1`, [crew_assignment_id, value],
    );
    await reject('cannot update to Rejected without a reason', '23514', () => rejectAssignment(null));

    const initial = await history({ from_status: null, to_status: 'Pending', acted_by: null });
    await t.test('generated history identity and initial system event', () => {
      assert.match(initial.assignment_history_id, /^[1-9]\d*$/);
      assert.equal(initial.crew_assignment_id, crew_assignment_id);
      assert.equal(initial.from_status, null);
      assert.equal(initial.to_status, 'Pending');
      assert.equal(initial.acted_by, null);
    });
    await t.test('history with a previous status and actor', async () => {
      const event = await history({ to_status: 'Rejected', reason });
      assert.equal(event.from_status, 'Pending');
      assert.equal(event.to_status, 'Rejected');
      assert.equal(event.acted_by, acted_by);
    });
    const [{ missing }] = await query(`SELECT greatest(
      (SELECT max(user_id) FROM users), (SELECT max(outage_id) FROM outages),
      (SELECT max(crew_id) FROM crews), (SELECT max(crew_assignment_id) FROM crew_assignments),
      (SELECT max(assignment_history_id) FROM assignment_history)
    ) + 1 AS missing`);
    await reject('explicit assignment identity', '428C9', () => assign({ crew_assignment_id: missing }));
    await reject('explicit history identity', '428C9', () => history({ assignment_history_id: missing }));
    for (const key of ['outage_id', 'crew_id', 'assigned_by', 'acting_user_id']) {
      await reject('unknown assignment ' + key, '23503', () => assign({ [key]: missing }));
    }
    for (const key of ['crew_assignment_id', 'acted_by']) {
      await reject('unknown history ' + key, '23503', () => history({ [key]: missing }));
    }
    for (const key of ['from_status', 'to_status']) {
      await reject('invalid history ' + key, '23514', () => history({ [key]: 'Unknown' }));
    }
    for (const [label, table, key, id] of [
      ['outage', 'outages', 'outage_id', outage_id],
      ['crew', 'crews', 'crew_id', crew_id],
      ['assigner', 'users', 'user_id', assigned_by],
      ['acting user', 'users', 'user_id', acting_user_id],
      ['assignment', 'crew_assignments', 'crew_assignment_id', crew_assignment_id],
      ['history actor', 'users', 'user_id', acted_by],
    ]) {
      await reject('cannot delete referenced ' + label, '23503', () =>
        query(`DELETE FROM ${table} WHERE ${key} = $1`, [id]));
    }

    const attempts = () => query(
      'SELECT * FROM crew_assignments WHERE outage_id = $1 ORDER BY crew_assignment_id', [outage_id],
    );
    const outage = async () => (await query('SELECT * FROM outages WHERE outage_id = $1', [outage_id]))[0];
    await t.test('rejection leaves outage status unchanged', async () => {
      const before = await outage();
      await rejectAssignment(reason);
      assert.equal((await attempts())[0].assignment_status, 'Rejected');
      assert.equal((await outage()).current_status, before.current_status);
    });
    const previous = await attempts();
    const retry = await assign();
    await t.test('same crew can be assigned again without losing earlier attempts', async () => {
      assert.equal(retry.crew_id, first.crew_id);
      assert.notEqual(retry.crew_assignment_id, crew_assignment_id);
      assert.deepEqual(await attempts(), [...previous, retry]);
    });

    const snapshot = async () => ({
      assignments: await attempts(),
      outage: await outage(),
      events: await query('SELECT * FROM assignment_history WHERE crew_assignment_id = $1', [retry.crew_assignment_id]),
      statuses: await query('SELECT * FROM outage_status_history WHERE outage_id = $1', [outage_id]),
    });
    await t.test('coordinated assignment and outage changes roll back together on failure', async () => {
      const before = await snapshot();
      await query('SAVEPOINT response');
      try {
        await query(`UPDATE crew_assignments SET assignment_status = 'Accepted',
          acting_user_id = $2, responded_at = now() WHERE crew_assignment_id = $1`,
          [retry.crew_assignment_id, acting_user_id]);
        const event = await history({ crew_assignment_id: retry.crew_assignment_id, acted_by: acting_user_id });
        await query("UPDATE outages SET current_status = 'Response In Progress' WHERE outage_id = $1", [outage_id]);
        const status = await insert('outage_status_history', {
          outage_id, from_status: before.outage.current_status, to_status: 'Response In Progress',
          changed_by: acting_user_id,
        });
        const after = await snapshot();
        assert.equal(after.assignments.at(-1).assignment_status, 'Accepted');
        assert.equal(after.outage.current_status, 'Response In Progress');
        assert.deepEqual(after.events, [event]);
        assert.deepEqual(after.statuses, [status]);
        await assert.rejects(history({ crew_assignment_id: retry.crew_assignment_id, to_status: 'Invalid' }),
          { code: '23514' });
      } finally {
        await query('ROLLBACK TO SAVEPOINT response');
        await query('RELEASE SAVEPOINT response');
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
