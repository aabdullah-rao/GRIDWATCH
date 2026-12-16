import { EntitySchema } from 'typeorm';

export default new EntitySchema({
  name: 'User',
  tableName: 'users',
  columns: {
    user_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    role_id: { type: 'bigint' },
    employee_no: { type: 'varchar', length: 30, nullable: true, unique: true },
    full_name: { type: 'varchar', length: 120 },
    email: { type: 'varchar', length: 254, unique: true },
    phone: { type: 'varchar', length: 30, nullable: true },
    password_hash: { type: 'varchar', length: 255, select: false },
    account_status: { type: 'varchar', length: 20, default: 'active' },
    is_active: { type: 'boolean', default: true },
    last_login_at: { type: 'timestamptz', nullable: true },
    created_at: { type: 'timestamptz', default: () => 'now()' },
    updated_at: { type: 'timestamptz', default: () => 'now()' },
    archived_at: { type: 'timestamptz', nullable: true },
  },
  relations: {
    role: {
      type: 'many-to-one',
      target: 'Role',
      nullable: false,
      joinColumn: { name: 'role_id', referencedColumnName: 'role_id' },
      onDelete: 'NO ACTION',
    },
  },
  checks: [{ expression: '"account_status" IN (\'active\', \'inactive\', \'locked\')' }],
  indices: [{ columns: ['role_id', 'is_active'] }],
});
