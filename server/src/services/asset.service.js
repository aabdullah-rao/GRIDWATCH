import db from '../config/data-source.js';
import env from '../config/env.js';
import Asset from '../database/entities/asset.entity.js';
import { lookups } from './infrastructure-lookup.service.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { writeAudit } from './audit.service.js';
import { fail } from '../validators/asset.validator.js';

function directory(tx, detail = false) {
  const columns = [...lookups.assets.fields, 'condition_label', 'condition_score'];
  if (detail) columns.push('location_description', 'rated_capacity', 'rating_unit', 'notes',
    'created_at', 'updated_at', 'archived_at');
  const query = tx.createQueryBuilder(Asset, 'item')
    .innerJoin('item.asset_type', 'kind')
    .innerJoin('item.zone', 'zone')
    .innerJoin('zone.service_area', 'area')
    .leftJoin('item.feeder', 'feeder', 'feeder.zone_id = zone.zone_id')
    .where('zone.is_active AND area.is_active')
    .select(columns.map(field => 'item.' + field + ' AS ' + field))
    .addSelect('kind.type_name', 'type_name').addSelect('zone.zone_name', 'zone_name')
    .addSelect('area.service_area_id', 'service_area_id').addSelect('area.area_name', 'area_name')
    .addSelect('feeder.feeder_name', 'feeder_name');
  if (detail) query.addSelect('item.xmin::text', 'revision')
    .addSelect("to_char(item.installation_date, 'YYYY-MM-DD')", 'installation_date');
  return query;
}

const live = "item.archived_at IS NULL AND item.asset_status <> 'archived'";

export function listAssets({ page, limit, search, filters, status }) {
  return db.transaction('REPEATABLE READ', async tx => {
    const query = directory(tx);
    query.andWhere(status === 'archived' ? "item.asset_status = 'archived'" : live);
    if (status && status !== 'archived') query.andWhere('item.asset_status = :status', { status });
    for (const [key, column] of Object.entries(lookups.assets.filters)) {
      if (filters[key]) query.andWhere(column + ' = :' + key, { [key]: filters[key] });
    }
    if (search) {
      const pattern = '%' + search.replace(/[\\%_]/g, '\\$&') + '%';
      query.andWhere('(item.asset_tag ILIKE :pattern OR item.asset_name ILIKE :pattern)', { pattern });
    }
    const total = await query.getCount();
    const offset = (page - 1) * limit;
    const data = offset >= total ? [] : await query.orderBy('item.asset_id', 'DESC')
      .offset(offset).limit(limit).getRawMany();
    return { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  });
}

export async function getAsset(id, archived, tx = db.manager) {
  const query = directory(tx, true).andWhere('item.asset_id = :id', { id });
  if (!archived) query.andWhere(live);
  const row = await query.getRawOne();
  if (!row) fail(404);
  return row;
}

async function validateParents(tx, asset, current) {
  const lock = { mode: 'pessimistic_read' };
  const zone = await tx.findOne('Zone', { where: { zone_id: asset.zone_id, is_active: true }, lock });
  if (!zone || !await tx.findOne('ServiceArea', {
    where: { service_area_id: zone.service_area_id, is_active: true }, lock,
  })) fail();
  if (!await tx.findOne('AssetType', { where: { asset_type_id: asset.asset_type_id }, lock })) fail();
  if (asset.feeder_id) {
    const where = { feeder_id: asset.feeder_id, zone_id: asset.zone_id };
    // A historical feeder may be retained but cannot be newly assigned.
    if (asset.feeder_id !== current?.feeder_id) where.is_active = true;
    if (!await tx.findOne('Feeder', { where, lock })) fail();
  }
}

export async function writeAsset(actor, operation, id, { revision, values }) {
  const action = 'assets.' + operation;
  try {
    return await db.transaction(async tx => {
      for (const key of ['assets.read', action]) {
        if (!await hasRoleGrant(tx, actor.user_id, key, actor.role.role_name, true)) fail(403);
      }
      let current;
      if (id) {
        current = await directory(tx, true).andWhere('item.asset_id = :id', { id })
          .setLock('pessimistic_write', undefined, ['item']).getRawOne();
        if (!current) fail(404);
        if (current.archived_at || current.asset_status === 'archived' || current.revision !== revision) fail(409);
      }
      if (operation !== 'archive') await validateParents(tx, { ...current, ...values }, current);
      if (!id) {
        const inserted = await tx.insert(Asset, { ...values, created_by: actor.user_id });
        id = inserted.identifiers[0].asset_id;
      } else {
        const changes = operation === 'archive'
          ? { archived_at: () => 'clock_timestamp()', asset_status: 'archived' } : values;
        await tx.update(Asset, { asset_id: id }, { ...changes, updated_at: () => 'clock_timestamp()' });
      }
      if (env.AUDIT_REQUIRED) await writeAudit(tx, { action, assetId: id, actorId: actor.user_id });
      return getAsset(id, true, tx);
    });
  } catch (error) {
    if ((error.code === '23505' && error.driverError?.table === 'assets') ||
        ['40001', '40P01'].includes(error.code)) fail(409);
    throw error;
  }
}
