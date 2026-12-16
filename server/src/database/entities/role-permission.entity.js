import { EntitySchema } from 'typeorm';

export default new EntitySchema({
  name: 'RolePermission',
  tableName: 'role_permissions',
  columns: {
    role_id: { type: 'bigint', primary: true },
    permission_id: { type: 'bigint', primary: true },
    created_at: { type: 'timestamptz', default: () => 'now()' },
  },
  relations: {
    role: {
      type: 'many-to-one',
      target: 'Role',
      nullable: false,
      joinColumn: { name: 'role_id', referencedColumnName: 'role_id' },
      onDelete: 'NO ACTION',
    },
    permission: {
      type: 'many-to-one',
      target: 'Permission',
      nullable: false,
      joinColumn: { name: 'permission_id', referencedColumnName: 'permission_id' },
      onDelete: 'NO ACTION',
    },
  },
  indices: [{ columns: ['permission_id'] }],
});
