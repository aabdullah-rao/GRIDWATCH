import { EntitySchema } from 'typeorm';

// For new diagnoses, the service must verify the assignment belongs to the outage,
// check technician role, crew membership and record access, and reject inactive categories.
// Apply diagnosis, repair and restoration status changes with their history in one
// transaction. Restoration submission and approval remain on the outage.
export default new EntitySchema({
  name: 'OutageDiagnosis',
  tableName: 'outage_diagnoses',
  columns: {
    diagnosis_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    outage_id: { type: 'bigint' },
    crew_assignment_id: { type: 'bigint', nullable: true },
    recorded_by: { type: 'bigint' },
    fault_category: { type: 'varchar', length: 100, nullable: true },
    root_cause_category_id: { type: 'bigint', nullable: true },
    diagnosis_details: { type: 'text' },
    repair_activity: { type: 'text', nullable: true },
    arrived_at: { type: 'timestamptz', nullable: true },
    diagnosed_at: { type: 'timestamptz', default: () => 'now()' },
    repair_started_at: { type: 'timestamptz', nullable: true },
    repair_completed_at: { type: 'timestamptz', nullable: true },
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
    crew_assignment: {
      type: 'many-to-one',
      target: 'CrewAssignment',
      createForeignKeyConstraints: false,
      nullable: true,
      joinColumn: { name: 'crew_assignment_id', referencedColumnName: 'crew_assignment_id' },
      onDelete: 'NO ACTION',
    },
    recorder: {
      type: 'many-to-one',
      target: 'User',
      nullable: false,
      joinColumn: { name: 'recorded_by', referencedColumnName: 'user_id' },
      onDelete: 'NO ACTION',
    },
    root_cause_category: {
      type: 'many-to-one',
      target: 'RootCauseCategory',
      nullable: true,
      joinColumn: { name: 'root_cause_category_id', referencedColumnName: 'root_cause_category_id' },
      onDelete: 'NO ACTION',
    },
  },
  // Keep outage_id owned by the outage relation. The composite FK uses
  // PostgreSQL's default MATCH SIMPLE when the assignment ID is null.
  foreignKeys: [{
    target: 'CrewAssignment',
    columnNames: ['crew_assignment_id', 'outage_id'],
    referencedColumnNames: ['crew_assignment_id', 'outage_id'],
    onDelete: 'NO ACTION',
    onUpdate: 'NO ACTION',
  }],
  checks: [
    { expression: '"version" >= 1' },
    { expression: `"repair_completed_at" >= "repair_started_at"` },
  ],
  indices: [
    { columns: ['outage_id', 'diagnosed_at'] },
    { columns: ['crew_assignment_id'] },
    { columns: ['root_cause_category_id'] },
  ],
});
