import { EntitySchema } from 'typeorm';

export default new EntitySchema({
  name: 'AssetType',
  tableName: 'asset_types',
  columns: {
    asset_type_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    type_code: { type: 'varchar', length: 40, unique: true },
    type_name: { type: 'varchar', length: 100, unique: true },
    description: { type: 'text', nullable: true },
    default_maintenance_interval_days: { type: 'integer', nullable: true },
  },
  checks: [
    { expression: `"default_maintenance_interval_days" > 0` },
  ],
});
