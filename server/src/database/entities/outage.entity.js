import { EntitySchema } from 'typeorm';

export const outageStatuses = `'New', 'Reported', 'Under Review', 'Classified', 'Awaiting Crew',
  'Crew Assigned', 'Response In Progress', 'Repair In Progress', 'Pending Restoration Approval',
  'Restored', 'Closed', 'Cancelled'`;

export default new EntitySchema({
  name: 'Outage',
  tableName: 'outages',
  columns: {
    outage_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    outage_reference: { type: 'varchar', length: 40, unique: true },
    outage_type: { type: 'varchar', length: 20 },
    reported_by: { type: 'bigint' },
    customer_name: { type: 'varchar', length: 120, nullable: true },
    customer_phone: { type: 'varchar', length: 30, nullable: true },
    customer_email: { type: 'varchar', length: 254, nullable: true },
    description: { type: 'text' },
    priority: { type: 'varchar', length: 15 },
    severity: { type: 'varchar', length: 15 },
    current_status: { type: 'varchar', length: 40, default: 'New' },
    reported_at: { type: 'timestamptz', default: () => 'now()' },
    planned_start_at: { type: 'timestamptz', nullable: true },
    estimated_restoration_at: { type: 'timestamptz', nullable: true },
    actual_restoration_at: { type: 'timestamptz', nullable: true },
    restoration_type: { type: 'varchar', length: 20, nullable: true },
    restoration_submitted_by: { type: 'bigint', nullable: true },
    restoration_approved_by: { type: 'bigint', nullable: true },
    closed_by: { type: 'bigint', nullable: true },
    restoration_approved_at: { type: 'timestamptz', nullable: true },
    closed_at: { type: 'timestamptz', nullable: true },
    created_at: { type: 'timestamptz', default: () => 'now()' },
    updated_at: { type: 'timestamptz', default: () => 'now()' },
    archived_at: { type: 'timestamptz', nullable: true },
    // Automatic increments alone cannot prevent lost updates. Persistence adapters
    // must match the expected version and increment it in the same UPDATE.
    version: { type: 'integer', version: true, nullable: false, default: 1 },
  },
  relations: {
    reporter: {
      type: 'many-to-one',
      target: 'User',
      nullable: false,
      joinColumn: { name: 'reported_by', referencedColumnName: 'user_id' },
      onDelete: 'NO ACTION',
    },
    restoration_submitter: {
      type: 'many-to-one',
      target: 'User',
      nullable: true,
      joinColumn: { name: 'restoration_submitted_by', referencedColumnName: 'user_id' },
      onDelete: 'NO ACTION',
    },
    restoration_approver: {
      type: 'many-to-one',
      target: 'User',
      nullable: true,
      joinColumn: { name: 'restoration_approved_by', referencedColumnName: 'user_id' },
      onDelete: 'NO ACTION',
    },
    closer: {
      type: 'many-to-one',
      target: 'User',
      nullable: true,
      joinColumn: { name: 'closed_by', referencedColumnName: 'user_id' },
      onDelete: 'NO ACTION',
    },
  },
  checks: [
    { expression: '"version" >= 1' },
    { expression: `"outage_type" IN ('planned', 'unplanned')` },
    { expression: `"priority" IN ('low', 'medium', 'high', 'critical')` },
    { expression: `"severity" IN ('minor', 'moderate', 'major', 'critical')` },
    { expression: `"restoration_type" IN ('temporary', 'permanent')` },
    { expression: `"current_status" IN (${outageStatuses})` },
  ],
  indices: [
    { columns: ['current_status', 'priority'] },
    { columns: ['reported_at'] },
    { columns: ['estimated_restoration_at'] },
  ],
});
