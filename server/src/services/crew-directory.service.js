import db from '../config/data-source.js';
import Crew from '../database/entities/crew.entity.js';

function searchPattern(search) {
  return '%' + search.replace(/[\\%_]/g, '\\$&') + '%';
}

async function currentMembers(manager, crewIds, leadersOnly = false) {
  if (!crewIds.length) return [];
  return manager.query(`
    SELECT m.crew_id::text AS crew_id,
           m.crew_membership_id::text AS crew_membership_id,
           m.technician_id::text AS technician_id,
           u.full_name,
           p.employee_code,
           p.employment_status,
           m.is_crew_leader,
           m.valid_from::text AS valid_from,
           m.valid_to::text AS valid_to
    FROM crew_memberships m
    INNER JOIN technician_profiles p ON p.technician_id = m.technician_id
    INNER JOIN users u ON u.user_id = p.technician_id
    WHERE m.crew_id = ANY($1::bigint[])
      AND m.valid_from <= (statement_timestamp() AT TIME ZONE 'Asia/Karachi')::date
      AND (m.valid_to IS NULL OR m.valid_to >= (statement_timestamp() AT TIME ZONE 'Asia/Karachi')::date)
      AND u.archived_at IS NULL
      ${leadersOnly ? 'AND m.is_crew_leader = TRUE' : ''}
    ORDER BY m.crew_id, m.is_crew_leader DESC, u.full_name, m.crew_membership_id
  `, [crewIds]);
}

function attachMembers(crews, members) {
  const byCrew = new Map(crews.map(crew => [crew.crew_id, []]));
  for (const member of members) byCrew.get(member.crew_id)?.push(member);
  return crews.map(crew => ({ ...crew, members: byCrew.get(crew.crew_id) }));
}

export function listCrews({ page, limit, search, active, homeServiceAreaId }) {
  return db.transaction('REPEATABLE READ', async manager => {
    const query = manager.getRepository(Crew).createQueryBuilder('crew')
      .leftJoin('crew.home_service_area', 'area')
      .select('crew.crew_id::text', 'crew_id')
      .addSelect('crew.crew_code', 'crew_code')
      .addSelect('crew.crew_name', 'crew_name')
      .addSelect('crew.home_service_area_id::text', 'home_service_area_id')
      .addSelect('crew.is_active', 'is_active')
      .addSelect('crew.created_at', 'created_at')
      .addSelect('area.area_name', 'area_name');
    if (active !== undefined) query.andWhere('crew.is_active = :active', { active });
    if (homeServiceAreaId !== undefined) {
      query.andWhere('crew.home_service_area_id = :homeServiceAreaId', { homeServiceAreaId });
    }
    if (search) {
      query.andWhere('(crew.crew_code ILIKE :pattern OR crew.crew_name ILIKE :pattern)',
        { pattern: searchPattern(search) });
    }

    const total = await query.getCount();
    const offset = (page - 1) * limit;
    const rows = offset >= total ? [] : await query.orderBy('crew.crew_id', 'ASC')
      .offset(offset).limit(limit).getRawMany();
    const crewIds = rows.map(row => row.crew_id);
    const [summary] = await manager.query(`
      SELECT
        (SELECT COUNT(*)::int FROM crews) AS total_crews,
        (SELECT COUNT(*)::int FROM technician_profiles p
          INNER JOIN users u ON u.user_id = p.technician_id
          WHERE u.archived_at IS NULL) AS total_technicians,
        (SELECT COUNT(*)::int FROM crews WHERE is_active = TRUE) AS active_crews,
        (SELECT COUNT(*)::int FROM crews WHERE is_active = FALSE) AS inactive_crews
    `);
    const counts = crewIds.length ? await manager.query(`
      SELECT m.crew_id::text AS crew_id, COUNT(DISTINCT m.technician_id)::int AS member_count
      FROM crew_memberships m
      INNER JOIN users u ON u.user_id = m.technician_id
      WHERE m.crew_id = ANY($1::bigint[])
        AND m.valid_from <= (statement_timestamp() AT TIME ZONE 'Asia/Karachi')::date
        AND (m.valid_to IS NULL OR m.valid_to >= (statement_timestamp() AT TIME ZONE 'Asia/Karachi')::date)
        AND u.archived_at IS NULL
      GROUP BY m.crew_id
    `, [crewIds]) : [];
    const memberCounts = new Map(counts.map(row => [row.crew_id, row.member_count]));
    const leaders = (await currentMembers(manager, crewIds, true))
      .map(({ technician_id, ...member }) => member);
    const crews = attachMembers(rows.map(row => ({
      ...row,
      memberCount: memberCounts.get(row.crew_id) ?? 0,
    })), leaders);

    return {
      data: crews,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      summary: {
        totalCrews: summary.total_crews,
        totalTechnicians: summary.total_technicians,
        activeCrews: summary.active_crews,
        inactiveCrews: summary.inactive_crews,
      },
    };
  });
}

export function getCrew(id) {
  return db.transaction('REPEATABLE READ', async manager => {
    const crew = await manager.getRepository(Crew).createQueryBuilder('crew')
      .leftJoin('crew.home_service_area', 'area')
      .select('crew.crew_id::text', 'crew_id')
      .addSelect('crew.crew_code', 'crew_code')
      .addSelect('crew.crew_name', 'crew_name')
      .addSelect('crew.home_service_area_id::text', 'home_service_area_id')
      .addSelect('crew.is_active', 'is_active')
      .addSelect('crew.created_at', 'created_at')
      .addSelect('area.area_name', 'area_name')
      .where('crew.crew_id = :id', { id })
      .getRawOne();
    if (!crew) throw Object.assign(new Error('Crew not found.'), { statusCode: 404 });

    const rows = await currentMembers(manager, [id]);
    const memberCount = new Set(rows.map(member => member.technician_id)).size;
    const members = rows.map(({ technician_id, ...member }) => member);
    return { ...crew, memberCount, members };
  });
}
