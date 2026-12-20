import { EntitySchema } from 'typeorm';

// Future business logic must check overlapping periods and serialize competing
// leader assignments while allowing a technician to rejoin the same crew.
export default new EntitySchema({
  name: 'CrewMembership',
  tableName: 'crew_memberships',
  columns: {
    crew_membership_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    crew_id: { type: 'bigint' },
    technician_id: { type: 'bigint' },
    is_crew_leader: { type: 'boolean', default: false },
    valid_from: { type: 'date' },
    valid_to: { type: 'date', nullable: true },
    created_at: { type: 'timestamptz', default: () => 'now()' },
  },
  relations: {
    crew: {
      type: 'many-to-one',
      target: 'Crew',
      nullable: false,
      joinColumn: { name: 'crew_id', referencedColumnName: 'crew_id' },
      onDelete: 'NO ACTION',
    },
    technician: {
      type: 'many-to-one',
      target: 'TechnicianProfile',
      nullable: false,
      joinColumn: { name: 'technician_id', referencedColumnName: 'technician_id' },
      onDelete: 'NO ACTION',
    },
  },
  checks: [
    { expression: `"valid_to" >= "valid_from"` },
  ],
  indices: [
    { columns: ['crew_id', 'valid_from', 'valid_to'] },
    { columns: ['technician_id', 'valid_from', 'valid_to'] },
  ],
});
