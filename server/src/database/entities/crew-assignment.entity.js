import { EntitySchema } from 'typeorm';

export const assignmentStatuses = `'Pending', 'Accepted', 'Rejected', 'Withdrawn', 'Completed'`;

// The service layer must authorize transitions, check crew eligibility and active
// assignment conflicts, handle reassignment, and update both histories in one
// transaction. Rejecting an assignment must never automatically cancel the outage.
export default new EntitySchema({
  name: 'CrewAssignment',
  tableName: 'crew_assignments',
  columns: {
    crew_assignment_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    outage_id: { type: 'bigint' },
    previous_assignment_id: { type: 'bigint', nullable: true },
    crew_id: { type: 'bigint' },
    assigned_by: { type: 'bigint' },
    acting_user_id: { type: 'bigint', nullable: true },
    assignment_status: { type: 'varchar', length: 20, default: 'Pending' },
    assigned_at: { type: 'timestamptz', default: () => 'now()' },
    responded_at: { type: 'timestamptz', nullable: true },
    rejection_reason: { type: 'text', nullable: true },
    withdrawn_at: { type: 'timestamptz', nullable: true },
    completed_at: { type: 'timestamptz', nullable: true },
    created_at: { type: 'timestamptz', default: () => 'now()' },
    // Automatic increments alone cannot prevent lost updates. Persistence adapters
    // must match the expected version and increment it in the same UPDATE.
    version: { type: 'integer', version: true, nullable: false, default: 1 },
  },
  relations: {
    outage: {
      type: 'many-to-one',
      target: 'Outage',
      nullable: false,
      joinColumn: { name: 'outage_id', referencedColumnName: 'outage_id' },
      onDelete: 'NO ACTION',
    },
    previous_assignment: {
      type: 'many-to-one',
      target: 'CrewAssignment',
      createForeignKeyConstraints: false,
      nullable: true,
      joinColumn: { name: 'previous_assignment_id', referencedColumnName: 'crew_assignment_id' },
      onDelete: 'NO ACTION',
    },
    crew: {
      type: 'many-to-one',
      target: 'Crew',
      nullable: false,
      joinColumn: { name: 'crew_id', referencedColumnName: 'crew_id' },
      onDelete: 'NO ACTION',
    },
    assigner: {
      type: 'many-to-one',
      target: 'User',
      nullable: false,
      joinColumn: { name: 'assigned_by', referencedColumnName: 'user_id' },
      onDelete: 'NO ACTION',
    },
    acting_user: {
      type: 'many-to-one',
      target: 'User',
      nullable: true,
      joinColumn: { name: 'acting_user_id', referencedColumnName: 'user_id' },
      onDelete: 'NO ACTION',
    },
  },
  uniques: [
    { columns: ['crew_assignment_id', 'outage_id'] },
  ],
  // Keep outage_id owned by the outage relation. The composite FK uses
  // PostgreSQL's default MATCH SIMPLE when the assignment ID is null.
  foreignKeys: [{
    target: 'CrewAssignment',
    columnNames: ['previous_assignment_id', 'outage_id'],
    referencedColumnNames: ['crew_assignment_id', 'outage_id'],
    onDelete: 'NO ACTION',
    onUpdate: 'NO ACTION',
  }],
  checks: [
    { expression: '"previous_assignment_id" <> "crew_assignment_id"' },
    { expression: '"version" >= 1' },
    { expression: `"assignment_status" IN (${assignmentStatuses})` },
    { expression: `"assignment_status" <> 'Rejected' OR ("rejection_reason" IS NOT NULL AND btrim("rejection_reason") <> '')` },
  ],
  indices: [
    { columns: ['previous_assignment_id'] },
    { columns: ['outage_id', 'assigned_at'] },
    { columns: ['crew_id', 'assignment_status'] },
  ],
});
