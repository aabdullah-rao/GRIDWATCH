import db from '../config/data-source.js';
import ServiceArea from '../database/entities/service-area.entity.js';
import Zone from '../database/entities/zone.entity.js';

function fail(statusCode, message) {
  throw Object.assign(new Error(message), { statusCode });
}

export async function listAreas({ page, limit, search, active }) {
  const query = db.getRepository(ServiceArea).createQueryBuilder('area');
  if (search) {
    const pattern = '%' + search.replace(/[\\%_]/g, '\\$&') + '%';
    query.andWhere('(area.area_code ILIKE :pattern OR area.area_name ILIKE :pattern)', { pattern });
  }
  if (active !== undefined) query.andWhere('area.is_active = :active', { active });

  const [data, total] = await query.orderBy('area.service_area_id', 'ASC')
    .skip((page - 1) * limit).take(limit).getManyAndCount();
  return { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

export async function getArea(id) {
  const area = await db.getRepository(ServiceArea).findOneBy({ service_area_id: id });
  if (!area) fail(404, 'Service area not found.');
  return area;
}

// Let PostgreSQL arbitrate simultaneous writes to the same code.
async function writeArea(query) {
  try {
    const result = await query.returning('*').execute();
    return result.raw[0];
  } catch (error) {
    if (error.driverError?.code === '23505' && error.driverError.constraint === 'UQ_e53dfc9826056bfcd80b25b9a0d') {
      fail(409, 'Service area code already exists.');
    }
    throw error;
  }
}

export function createArea(values) {
  return writeArea(db.getRepository(ServiceArea).createQueryBuilder().insert().values(values));
}

export function updateArea(id, values) {
  return db.transaction(async manager => {
    const areas = manager.getRepository(ServiceArea);
    const where = { service_area_id: id };
    const area = await areas.findOne({ where, lock: { mode: 'pessimistic_write' } });
    if (!area) fail(404, 'Service area not found.');

    // Future zone writers must lock the parent first and recheck its status.
    if (values.is_active === false && await manager.getRepository(Zone).existsBy({
      ...where, is_active: true,
    })) {
      fail(409, 'Cannot deactivate a service area with active zones.');
    }
    return writeArea(areas.createQueryBuilder().update()
      .set({ ...values, updated_at: () => 'clock_timestamp()' }).where(where));
  });
}