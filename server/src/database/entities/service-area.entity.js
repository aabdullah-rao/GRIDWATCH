import { EntitySchema } from 'typeorm';

export default new EntitySchema({
  name: 'ServiceArea',
  tableName: 'service_areas',
  columns: {
    service_area_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    area_code: { type: 'varchar', length: 30, unique: true },
    area_name: { type: 'varchar', length: 120 },
    description: { type: 'text', nullable: true },
    is_active: { type: 'boolean', default: true },
    created_at: { type: 'timestamptz', default: () => 'now()' },
    updated_at: { type: 'timestamptz', default: () => 'now()' },
  },
});
