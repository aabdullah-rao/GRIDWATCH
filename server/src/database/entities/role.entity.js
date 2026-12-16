import { EntitySchema } from 'typeorm';

export default new EntitySchema({
  name: 'Role',
  tableName: 'roles',
  columns: {
    role_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    role_name: { type: 'varchar', length: 60, unique: true },
    description: { type: 'varchar', length: 250, nullable: true },
    created_at: { type: 'timestamptz', default: () => 'now()' },
  },
});
