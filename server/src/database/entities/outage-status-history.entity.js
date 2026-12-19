import { EntitySchema } from 'typeorm';
import { outageStatuses } from './outage.entity.js';

export default new EntitySchema({
  name: 'OutageStatusHistory',
  tableName: 'outage_status_history',
  columns: {
    outage_status_history_id: { type: 'bigint', primary: true, generated: 'identity', generatedIdentity: 'ALWAYS' },
    outage_id: { type: 'bigint' },
    from_status: { type: 'varchar', length: 40, nullable: true },
    to_status: { type: 'varchar', length: 40 },
    changed_by: { type: 'bigint', nullable: true },
    change_reason: { type: 'text', nullable: true },
    changed_at: { type: 'timestamptz', default: () => 'now()' },
  },
  relations: {
    outage: {
      type: 'many-to-one',
      target: 'Outage',
      nullable: false,
      joinColumn: { name: 'outage_id', referencedColumnName: 'outage_id' },
      onDelete: 'NO ACTION',
    },
    changer: {
      type: 'many-to-one',
      target: 'User',
      nullable: true,
      joinColumn: { name: 'changed_by', referencedColumnName: 'user_id' },
      onDelete: 'NO ACTION',
    },
  },
  checks: [
    { expression: `"from_status" IN (${outageStatuses})` },
    { expression: `"to_status" IN (${outageStatuses})` },
  ],
  indices: [
    { columns: ['outage_id', 'changed_at'] },
  ],
});
