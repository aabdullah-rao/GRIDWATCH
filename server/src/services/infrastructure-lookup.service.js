import db from '../config/data-source.js';

// Only these server-defined identifiers are used in SQL expressions.
export const lookups = {
  zones: {
    entity: 'Zone', id: 'zone_id', codes: ['zone_code', 'zone_name'],
    fields: ['zone_id', 'service_area_id', 'zone_code', 'zone_name'],
    filters: { service_area_id: 'zone.service_area_id' },
  },
  feeders: {
    entity: 'Feeder', id: 'feeder_id', codes: ['feeder_code', 'feeder_name'],
    fields: ['feeder_id', 'zone_id', 'feeder_code', 'feeder_name'],
    filters: { service_area_id: 'zone.service_area_id', zone_id: 'item.zone_id' },
  },
  assets: {
    entity: 'Asset', id: 'asset_id', codes: ['asset_tag', 'asset_name'],
    fields: ['asset_id', 'asset_tag', 'asset_name', 'asset_type_id', 'zone_id', 'feeder_id', 'asset_status'],
    filters: {
      service_area_id: 'zone.service_area_id', zone_id: 'item.zone_id',
      feeder_id: 'item.feeder_id', asset_type_id: 'item.asset_type_id',
    },
  },
  assetTypes: {
    entity: 'AssetType', id: 'asset_type_id', codes: ['type_code', 'type_name'],
    fields: ['asset_type_id', 'type_code', 'type_name'],
    filters: {},
  },
};

export function listLookup(spec, { page, limit, search, filters }) {
  // Count and page must use the same visibility snapshot.
  return db.transaction('REPEATABLE READ', async manager => {
    const alias = spec.entity === 'Zone' ? 'zone' : 'item';
    const query = manager.getRepository(spec.entity).createQueryBuilder(alias)
      .select(spec.fields.map(field => `${alias}.${field} AS ${field}`));

    if (spec.entity !== 'AssetType') {
      if (alias !== 'zone') query.innerJoin('item.zone', 'zone');
      query.innerJoin('zone.service_area', 'area')
        .where('zone.is_active = TRUE AND area.is_active = TRUE');
    }
    if (spec.entity === 'Feeder') query.andWhere('item.is_active = TRUE');
    if (spec.entity === 'Asset') {
      // Feeder membership is optional and does not determine asset eligibility.
      query.andWhere("item.archived_at IS NULL AND item.asset_status <> 'archived'");
    }
    for (const [key, column] of Object.entries(spec.filters)) {
      if (Object.hasOwn(filters, key)) query.andWhere(`${column} = :${key}`, { [key]: filters[key] });
    }
    if (search) {
      const pattern = '%' + search.replace(/[\\%_]/g, '\\$&') + '%';
      const terms = spec.codes.map(field => `${alias}.${field} ILIKE :pattern`);
      query.andWhere('(' + terms.join(' OR ') + ')', { pattern });
    }

    const total = await query.getCount();
    const offset = (page - 1) * limit;
    const data = offset >= total ? [] : await query.orderBy(`${alias}.${spec.id}`, 'ASC')
      .offset(offset).limit(limit).getRawMany();
    return { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  });
}
