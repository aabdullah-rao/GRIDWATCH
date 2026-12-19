import { EntitySchema } from 'typeorm';

export default new EntitySchema({
  name: 'TechnicianProfile',
  tableName: 'technician_profiles',
  columns: {
    technician_id: { type: 'bigint', primary: true },
    employee_code: { type: 'varchar', length: 30, nullable: true, unique: true },
    employment_status: { type: 'varchar', length: 20, default: 'active' },
    notes: { type: 'text', nullable: true },
    created_at: { type: 'timestamptz', default: () => 'now()' },
  },
  relations: {
    user: {
      type: 'one-to-one',
      target: 'User',
      nullable: false,
      joinColumn: { name: 'technician_id', referencedColumnName: 'user_id' },
      onDelete: 'NO ACTION',
    },
  },
  checks: [
    { expression: `"employment_status" IN ('active', 'inactive', 'suspended')` },
  ],
});
