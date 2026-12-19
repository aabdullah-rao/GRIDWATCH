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
  },
  relations: {
    outage: {
      type: 'many-to-one',
      target: 'Outage',
      nullable: false,
      joinColumn: { name: 'outage_id', referencedColumnName: 'outage_id' },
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
  checks: [
    { expression: `"assignment_status" IN (${assignmentStatuses})` },
    { expression: `"assignment_status" <> 'Rejected' OR ("rejection_reason" IS NOT NULL AND btrim("rejection_reason") <> '')` },
  ],
  indices: [
    { columns: ['outage_id', 'assigned_at'] },
    { columns: ['crew_id', 'assignment_status'] },
  ],
});
