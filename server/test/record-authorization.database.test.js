import { historyAccess } from '../src/services/outage-history.service.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import db from '../src/config/data-source.js';
import {
  requireOutageOwner, requireIndependentReviewer, requireActiveCrewMember,
  requireCrewLeader, requireAssignmentMember, requireAssignmentDiagnosis,
} from '../src/services/record-authorization.service.js';

const database = 'gridwatch_migration_test';
const day = '2026-12-20';

test('record authorization uses only the caller transaction', async t => {
  db.setOptions({ database });
  await db.initialize();
  const runner = db.createQueryRunner();
  const tx = runner.manager;
  async function counts() {
    const result = {};
    for (const entity of db.entityMetadatas) result[entity.name] = await tx.count(entity.target);
    return result;
  }
  try {
    await runner.connect();
    const [{ name }] = await runner.query('SELECT current_database() AS name');
    assert.equal(name, database);
    const before = await counts();
    await runner.startTransaction();
    try {
      const example = (label, run) => t.test(label, async () => {
        await runner.startTransaction();
        try { await run(); } finally { await runner.rollbackTransaction(); }
      });
      const save = (entity, row) => tx.save(entity, row);
      const getRole = async role_name => (await tx.findOneBy('Role', { role_name })) ||
        save('Role', { role_name });
      const techRole = await getRole('Field Technician');
      const adminRole = await getRole('Administrator');
      async function account(role_id) {
        const { user_id } = await save('User', {
          role_id, email: randomUUID() + '@example.invalid', full_name: 'Fixture', password_hash: 'unusable',
        });
        return { user_id };
      }
      const actor = await account(techRole.role_id);
      const peer = await account(techRole.role_id);
      const admin = await account(adminRole.role_id);
      const technician_id = actor.user_id;
      const crew = () => save('Crew', { crew_code: randomUUID(), crew_name: 'Fixture' });
      const { crew_id } = await crew();
      const otherCrew = await crew();
      const member = (id, leader) => save('CrewMembership', {
        technician_id: id, crew_id, valid_from: day, valid_to: null, is_crew_leader: leader,
      });
      await save('TechnicianProfile', { technician_id });
      await save('TechnicianProfile', { technician_id: peer.user_id });
      const { crew_membership_id } = await member(technician_id, true);
      const other = await member(peer.user_id, false);
      const outage = () => save('Outage', {
        outage_reference: randomUUID(), outage_type: 'unplanned', description: 'Fixture',
        priority: 'high', severity: 'major', reported_by: technician_id,
        restoration_submitted_by: technician_id,
      });
      const { outage_id } = await outage();
      const second = await outage();
      const assignment = (outage_id, crew_id) => save('CrewAssignment', {
        outage_id, crew_id, assigned_by: admin.user_id, assignment_status: 'Accepted',
      });
      const { crew_assignment_id } = await assignment(outage_id, crew_id);
      const foreign = await assignment(second.outage_id, crew_id);
      const differentCrew = await assignment(outage_id, otherCrew.crew_id);
      const target = { outageId: outage_id, assignmentId: crew_assignment_id };
      const access = (ids = target, statuses = ['Accepted']) =>
        requireAssignmentMember(tx, actor, ids, statuses, day);
      const deny = (promise, status = 403) => assert.rejects(promise, { status });

      await example('owner and independent reviewer checks use stored actors only', async () => {
        assert.deepEqual(await requireOutageOwner(tx, actor, outage_id), { outageId: outage_id });
        await deny(requireOutageOwner(tx, { ...admin, reported_by: admin.user_id }, outage_id));
        await deny(requireIndependentReviewer(tx, actor, outage_id));
        await requireIndependentReviewer(tx, peer, outage_id);
        await tx.update('Outage', { outage_id }, { restoration_submitted_by: null });
        await deny(requireIndependentReviewer(tx, peer, outage_id));
        await tx.update('Outage', { outage_id }, { archived_at: new Date() });
        await deny(requireOutageOwner(tx, actor, outage_id), 404);
        await deny(access(), 404);
      });

      await example('unavailable actors and missing targets fail closed', async () => {
        const missing = '9223372036854775807';
        await deny(requireOutageOwner(tx, { user_id: missing }, outage_id), 401);
        await deny(requireOutageOwner(tx, actor, missing), 404);
        await deny(access({ ...target, assignmentId: missing }), 404);
        await deny(requireActiveCrewMember(tx, actor, missing, day));
        for (const flags of [{ is_active: false }, { account_status: 'locked' },
          { account_status: 'inactive' }, { archived_at: new Date() }]) {
          await tx.update('User', actor, { is_active: true, account_status: 'active', archived_at: null, ...flags });
          await deny(access(), 401);
          await deny(requireIndependentReviewer(tx, actor, outage_id), 401);
        }
      });

      await example('membership dates are inclusive, open ended and independent of the request', async () => {
        const active = date => requireActiveCrewMember(tx, actor, crew_id, date);
        await active(day);
        await active('2027-01-01');
        await deny(active('2026-12-19'));
        await tx.update('CrewMembership', { crew_membership_id }, { valid_to: day });
        await active(day);
        await deny(active('2026-12-21'));
        for (const invalid of ['2026-02-30', 'yesterday', null, new Date()]) await deny(active(invalid), 400);
        const [{ today }] = await runner.query(
          "SELECT to_char(statement_timestamp() AT TIME ZONE 'Asia/Karachi','YYYY-MM-DD') AS today"
        );
        await tx.update('CrewMembership', { crew_membership_id }, { valid_from: today, valid_to: null });
        await requireActiveCrewMember(tx, actor, crew_id);
      });

      await example('inactive crews, non-technicians, unavailable profiles and overlaps deny membership', async () => {
        await deny(requireActiveCrewMember(tx, actor, otherCrew.crew_id, day));
        await tx.update('Crew', { crew_id }, { is_active: false });
        await deny(access());
        await tx.update('Crew', { crew_id }, { is_active: true });
        const missingProfile = await account(techRole.role_id);
        await deny(requireActiveCrewMember(tx, missingProfile, crew_id, day));
        await save('TechnicianProfile', { technician_id: admin.user_id });
        await member(admin.user_id, false);
        await deny(requireActiveCrewMember(tx, admin, crew_id, day));
        for (const employment_status of ['inactive', 'suspended']) {
          await tx.update('TechnicianProfile', { technician_id }, { employment_status });
          await deny(access());
          await deny(requireCrewLeader(tx, actor, crew_id, day));
        }
        await tx.update('TechnicianProfile', { technician_id }, { employment_status: 'active' });
        await member(technician_id, false);
        await deny(access());
        await deny(requireCrewLeader(tx, actor, crew_id, day));
      });

      await example('leadership is optional and simultaneous leaders are ambiguous', async () => {
        const leader = () => requireCrewLeader(tx, actor, crew_id, day);
        assert.deepEqual(await leader(), { crewId: crew_id, membershipId: crew_membership_id });
        await requireActiveCrewMember(tx, peer, crew_id, day);
        await deny(requireCrewLeader(tx, peer, crew_id, day));
        await tx.update('CrewMembership', { crew_membership_id: other.crew_membership_id },
          { is_crew_leader: true });
        await deny(leader());
        await tx.update('CrewMembership', { crew_membership_id: other.crew_membership_id },
          { valid_from: '2026-12-21' });
        await leader();
      });

      await example('assignment access binds the outage, stored crew and explicit statuses', async () => {
        assert.deepEqual(await access(), {
          ...target, membershipId: crew_membership_id, crewId: crew_id, status: 'Accepted',
        });
        await deny(access(target, ['Pending']));
        await deny(access({ ...target, assignmentId: foreign.crew_assignment_id }), 404);
        await deny(access({ ...target, assignmentId: differentCrew.crew_assignment_id, crewId: crew_id }));
        await tx.update('CrewAssignment', { crew_assignment_id }, { assignment_status: 'Pending' });
        await deny(access());
        await access(target, ['Pending']);
      });

      await example('assigned history requires current grants, explicit statuses and both parents', async () => {
        const permissions = ['outages.read', 'assignments.read'];
        const user = { ...actor, role: { role_name: 'Field Technician' }, permissions };
        const role_id = techRole.role_id;
        const mappings = [];
        for (const permission_key of permissions) {
          const { permission_id } = await tx.findOneBy('Permission', { permission_key }) ??
            await save('Permission', { permission_key, module: permission_key.split('.')[0], description: 'Test' });
          mappings.push({ role_id, permission_id });
          await save('RolePermission', { role_id, permission_id });
        }
        await tx.update('CrewMembership', { crew_membership_id }, { valid_from: '2000-01-01' });
        const { assignment_history_id } = await save('AssignmentHistory', {
          crew_assignment_id, from_status: 'Pending', to_status: 'Accepted',
        });
        const { diagnosis_id } = await save('OutageDiagnosis', {
          outage_id, crew_assignment_id, recorded_by: technician_id, diagnosis_details: 'Excluded',
          fault_category: 'Electrical Fault',
        });
        const decide = async (manager, request) => {
          assert.equal(manager.queryRunner, runner);
          return { ...request, complete: true, allowedStatuses: ['Accepted'],
            historyIds: [assignment_history_id], assignmentIds: [request.assignmentId ?? crew_assignment_id],
            diagnosisIds: [diagnosis_id], fields: ['fault_category'] };
        };
        const history = historyAccess(user, 'assignment-history', { outageId: outage_id }, decide, tx);
        const assignmentGrant = history.authorize(user, outage_id);
        const entries = await history.read(outage_id, assignmentGrant.scope);
        assert.equal(entries[0].assignmentId, crew_assignment_id);
        assert.equal(entries[0].to_status, 'Accepted');
        const diagnosis = async (ids = target, policy = decide) => {
          const adapter = historyAccess(user, 'diagnosis-history', ids, policy, tx);
          const { scope } = adapter.authorize(user, ids.outageId, ids.assignmentId);
          return adapter.read(ids.outageId, ids.assignmentId, scope);
        };
        assert.deepEqual((await diagnosis()).entries, [{ fault_category: 'Electrical Fault' }]);
        await deny(diagnosis(target, async () => null));
        await deny(diagnosis({ ...target, assignmentId: differentCrew.crew_assignment_id }));
        await deny(diagnosis({ ...target, assignmentId: foreign.crew_assignment_id }), 404);
        await deny(history.read(outage_id, Symbol()));
        await tx.update('CrewAssignment', { crew_assignment_id }, { assignment_status: 'Pending' });
        await deny(diagnosis());
        await tx.update('CrewAssignment', { crew_assignment_id }, { assignment_status: 'Accepted' });
        await tx.delete('RolePermission', mappings[1]);
        await deny(diagnosis());
      });

      await example('repair and diagnosis checks require both parents on the same record', async () => {
        const diagnosis = async (outage_id, crew_assignment_id) => {
          const row = await save('OutageDiagnosis', {
            outage_id, crew_assignment_id, recorded_by: technician_id, diagnosis_details: 'Fixture',
          });
          return row.diagnosis_id;
        };
        const check = diagnosisId =>
          requireAssignmentDiagnosis(tx, actor, { ...target, diagnosisId }, ['Accepted'], day);
        const id = await diagnosis(outage_id, crew_assignment_id);
        assert.equal((await check(id)).diagnosisId, id);
        // Migration 7 prevents inconsistent parent pairs even before policy checks.
        for (const pair of [[second.outage_id, crew_assignment_id], [outage_id, foreign.crew_assignment_id]]) {
          await runner.startTransaction();
          try {
            await assert.rejects(diagnosis(...pair), { code: '23503', constraint: 'FK_fdb522dfe9b260790a9f441c4c6' });
          } finally { await runner.rollbackTransaction(); }
        }
        await deny(check(await diagnosis(second.outage_id, foreign.crew_assignment_id)), 404);
        await deny(check(await diagnosis(outage_id, differentCrew.crew_assignment_id)), 404);
        await deny(check(await diagnosis(outage_id, null)), 404);
        await deny(check('9223372036854775807'), 404);
      });
    } finally {
      await runner.rollbackTransaction();
    }
    assert.deepEqual(await counts(), before);
  } finally {
    try { await runner.release(); } finally { await db.destroy(); }
  }
});
