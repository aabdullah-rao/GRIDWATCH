import { EntitySchema } from 'typeorm';

export default new EntitySchema({
  name: 'Permission',
  tableName: 'permissions',
  columns: {
    permission_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    permission_key: { type: 'varchar', length: 100, unique: true },
    module: { type: 'varchar', length: 50 },
    description: { type: 'varchar', length: 250 },
  },
});
