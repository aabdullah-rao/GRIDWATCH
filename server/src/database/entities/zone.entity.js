import { EntitySchema } from 'typeorm';

export default new EntitySchema({
  name: 'Zone',
  tableName: 'zones',
  columns: {
    zone_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    service_area_id: { type: 'bigint' },
    zone_code: { type: 'varchar', length: 30 },
    zone_name: { type: 'varchar', length: 120 },
    is_active: { type: 'boolean', default: true },
    created_at: { type: 'timestamptz', default: () => 'now()' },
  },
  relations: {
    service_area: {
      type: 'many-to-one',
      target: 'ServiceArea',
      nullable: false,
      joinColumn: { name: 'service_area_id', referencedColumnName: 'service_area_id' },
      onDelete: 'NO ACTION',
    },
  },
  uniques: [{ columns: ['service_area_id', 'zone_code'] }],
  indices: [
    { columns: ['service_area_id', 'is_active'] },
  ],
});
