import { EntitySchema } from 'typeorm';

export default new EntitySchema({
  name: 'Feeder',
  tableName: 'feeders',
  columns: {
    feeder_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    zone_id: { type: 'bigint' },
    feeder_code: { type: 'varchar', length: 40 },
    feeder_name: { type: 'varchar', length: 120 },
    is_active: { type: 'boolean', default: true },
    created_at: { type: 'timestamptz', default: () => 'now()' },
  },
  relations: {
    zone: {
      type: 'many-to-one',
      target: 'Zone',
      nullable: false,
      joinColumn: { name: 'zone_id', referencedColumnName: 'zone_id' },
      onDelete: 'NO ACTION',
    },
  },
  uniques: [{ columns: ['zone_id', 'feeder_code'] }],
  indices: [
    { columns: ['zone_id', 'is_active'] },
  ],
});
