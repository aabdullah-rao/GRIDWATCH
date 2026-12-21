import db from '../../../config/data-source.js';
import ZoneLink from '../../../database/entities/outage-affected-zone.entity.js';
import AssetLink from '../../../database/entities/outage-affected-asset.entity.js';
import Assignment from '../../../database/entities/crew-assignment.entity.js';
import { validBigIntId } from '../controllers/controller-helpers.js';
import { withAuthorizedOutage } from './outage-list.js';

function deny() {
  const error = new Error('Access denied.');
  error.status = 403;
  throw error;
}

// Only a trusted policy can confirm full disclosure for this outage and section.
export async function requireSectionAccess(manager, scope, id, section, authorize, keys, ...context) {
  if (typeof authorize !== 'function') deny();
  const grant = await authorize(manager, scope, id, section, ...context);
  if (grant?.complete !== true || grant.outageId !== id || grant.section !== section) deny();
  for (const key of keys) {
    if (!Array.isArray(grant[key])) deny();
    for (const value of grant[key]) {
      if (!validBigIntId(value)) deny();
    }
  }
  return grant;
}

function checkRow(row, id, allowed, key) {
  if (row.outage_id !== id || !allowed.includes(row[key])) deny();
}

export const createReadResources = (resolveOutageIds, authorize, dataSource = db) => (id, scope) =>
  withAuthorizedOutage(id, scope, resolveOutageIds, dataSource, async manager => {
    const grant = await requireSectionAccess(manager, scope, id, 'resources', authorize,
      ['zoneIds', 'assetIds', 'areaIds']);

    const zones = await manager.getRepository(ZoneLink).createQueryBuilder('link')
      .innerJoin('link.zone', 'zone')
      .innerJoin('zone.service_area', 'area')
      .select(['link.outage_id AS outage_id', 'zone.zone_id AS zone_id',
        'zone.zone_code AS zone_code', 'zone.zone_name AS zone_name',
        'area.service_area_id AS service_area_id', 'area.area_name AS area_name'])
      .where('link.outage_id = :id', { id })
      .andWhere('link.zone_id = ANY(:zoneIds)', { zoneIds: grant.zoneIds })
      .andWhere('area.service_area_id = ANY(:areaIds)', { areaIds: grant.areaIds })
      .getRawMany();

    // An asset has a required zone even if its optional feeder is absent.
    const assets = await manager.getRepository(AssetLink).createQueryBuilder('link')
      .innerJoin('link.asset', 'asset')
      .innerJoin('asset.zone', 'zone')
      .innerJoin('zone.service_area', 'area')
      .select(['link.outage_id AS outage_id', 'asset.asset_id AS asset_id',
        'asset.asset_tag AS asset_tag', 'asset.asset_name AS asset_name',
        'area.service_area_id AS service_area_id', 'area.area_name AS area_name'])
      .where('link.outage_id = :id', { id })
      .andWhere('link.asset_id = ANY(:assetIds)', { assetIds: grant.assetIds })
      .andWhere('area.service_area_id = ANY(:areaIds)', { areaIds: grant.areaIds })
      .getRawMany();

    const areas = new Map();
    const affectedZones = new Map();
    const affectedAssets = new Map();
    for (const row of [...zones, ...assets]) {
      checkRow(row, id, grant.areaIds, 'service_area_id');
      const { service_area_id, area_name } = row;
      areas.set(service_area_id, { service_area_id, area_name });
    }
    for (const row of zones) {
      checkRow(row, id, grant.zoneIds, 'zone_id');
      const { zone_id, zone_code, zone_name } = row;
      affectedZones.set(zone_id, { zone_id, zone_code, zone_name });
    }
    for (const row of assets) {
      checkRow(row, id, grant.assetIds, 'asset_id');
      const { asset_id, asset_tag, asset_name } = row;
      affectedAssets.set(asset_id, { asset_id, asset_tag, asset_name });
    }
    if (areas.size !== grant.areaIds.length || affectedZones.size !== grant.zoneIds.length ||
        affectedAssets.size !== grant.assetIds.length) deny();
    return {
      affected_service_areas: [...areas.values()],
      affected_zones: [...affectedZones.values()],
      affected_assets: [...affectedAssets.values()],
    };
  });

export const createReadCrews = (resolveOutageIds, authorize, dataSource = db) => (id, scope) =>
  withAuthorizedOutage(id, scope, resolveOutageIds, dataSource, async manager => {
    const grant = await requireSectionAccess(manager, scope, id, 'crews', authorize, ['assignmentIds', 'crewIds']);
    const rows = await manager.getRepository(Assignment).createQueryBuilder('assignment')
      .innerJoin('assignment.crew', 'crew')
      .select(['assignment.outage_id AS outage_id', 'assignment.crew_assignment_id AS crew_assignment_id',
        'assignment.assignment_status AS assignment_status', 'crew.crew_id AS crew_id',
        'crew.crew_code AS crew_code', 'crew.crew_name AS crew_name'])
      .where('assignment.outage_id = :id', { id })
      .andWhere('assignment.crew_assignment_id = ANY(:assignmentIds)', { assignmentIds: grant.assignmentIds })
      .andWhere('crew.crew_id = ANY(:crewIds)', { crewIds: grant.crewIds })
      .getRawMany();

    const assignments = new Map();
    for (const row of rows) {
      checkRow(row, id, grant.assignmentIds, 'crew_assignment_id');
      checkRow(row, id, grant.crewIds, 'crew_id');
      const { crew_assignment_id, crew_id, crew_code, crew_name, assignment_status } = row;
      assignments.set(crew_assignment_id, { crew_assignment_id, crew_id, crew_code, crew_name, assignment_status });
    }
    const returnedCrews = new Set(rows.map(row => row.crew_id));
    if (assignments.size !== grant.assignmentIds.length || returnedCrews.size !== grant.crewIds.length) deny();
    return [...assignments.values()];
  });
