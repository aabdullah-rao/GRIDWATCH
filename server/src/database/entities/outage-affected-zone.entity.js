import { EntitySchema } from 'typeorm';

export default new EntitySchema({
  name: 'OutageAffectedZone',
  tableName: 'outage_affected_zones',
  columns: {
    outage_id: { type: 'bigint', primary: true },
    zone_id: { type: 'bigint', primary: true },
    impact_notes: { type: 'text', nullable: true },
  },
  relations: {
    outage: {
      type: 'many-to-one',
      target: 'Outage',
      nullable: false,
      joinColumn: { name: 'outage_id', referencedColumnName: 'outage_id' },
      onDelete: 'NO ACTION',
    },
    zone: {
      type: 'many-to-one',
      target: 'Zone',
      nullable: false,
      joinColumn: { name: 'zone_id', referencedColumnName: 'zone_id' },
      onDelete: 'NO ACTION',
    },
  },
  indices: [
    { columns: ['zone_id'] },
  ],
});
