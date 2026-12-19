import { EntitySchema } from 'typeorm';
import { assignmentStatuses } from './crew-assignment.entity.js';

export default new EntitySchema({
  name: 'AssignmentHistory',
  tableName: 'assignment_history',
  columns: {
    assignment_history_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    crew_assignment_id: { type: 'bigint' },
    from_status: { type: 'varchar', length: 20, nullable: true },
    to_status: { type: 'varchar', length: 20 },
    acted_by: { type: 'bigint', nullable: true },
    reason: { type: 'text', nullable: true },
    acted_at: { type: 'timestamptz', default: () => 'now()' },
  },
  relations: {
    crew_assignment: {
      type: 'many-to-one',
      target: 'CrewAssignment',
      nullable: false,
      joinColumn: { name: 'crew_assignment_id', referencedColumnName: 'crew_assignment_id' },
      onDelete: 'NO ACTION',
    },
    actor: {
      type: 'many-to-one',
      target: 'User',
      nullable: true,
      joinColumn: { name: 'acted_by', referencedColumnName: 'user_id' },
      onDelete: 'NO ACTION',
    },
  },
  checks: [
    { expression: `"from_status" IN (${assignmentStatuses})` },
    { expression: `"to_status" IN (${assignmentStatuses})` },
  ],
  indices: [
    { columns: ['crew_assignment_id', 'acted_at'] },
  ],
});
