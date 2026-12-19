import { EntitySchema } from 'typeorm';

export default new EntitySchema({
  name: 'RootCauseCategory',
  tableName: 'root_cause_categories',
  columns: {
    root_cause_category_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    category_name: { type: 'varchar', length: 100, unique: true },
    description: { type: 'text', nullable: true },
    is_active: { type: 'boolean', default: true },
  },
});
