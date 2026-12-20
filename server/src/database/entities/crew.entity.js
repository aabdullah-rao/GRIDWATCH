import { EntitySchema } from 'typeorm';

export default new EntitySchema({
  name: 'Crew',
  tableName: 'crews',
  columns: {
    crew_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    crew_code: { type: 'varchar', length: 40, unique: true },
    crew_name: { type: 'varchar', length: 100 },
    home_service_area_id: { type: 'bigint', nullable: true },
    is_active: { type: 'boolean', default: true },
    created_at: { type: 'timestamptz', default: () => 'now()' },
  },
  relations: {
    home_service_area: {
      type: 'many-to-one',
      target: 'ServiceArea',
      nullable: true,
      joinColumn: { name: 'home_service_area_id', referencedColumnName: 'service_area_id' },
      onDelete: 'NO ACTION',
    },
  },
  indices: [{ columns: ['home_service_area_id'] }],
});
