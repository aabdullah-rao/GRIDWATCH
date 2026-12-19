import { EntitySchema } from 'typeorm';

export default new EntitySchema({
  name: 'OutageAffectedAsset',
  tableName: 'outage_affected_assets',
  columns: {
    outage_id: { type: 'bigint', primary: true },
    asset_id: { type: 'bigint', primary: true },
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
    asset: {
      type: 'many-to-one',
      target: 'Asset',
      nullable: false,
      joinColumn: { name: 'asset_id', referencedColumnName: 'asset_id' },
      onDelete: 'NO ACTION',
    },
  },
  indices: [
    { columns: ['asset_id'] },
  ],
});
