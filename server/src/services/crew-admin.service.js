import db from '../config/data-source.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { writeAudit } from './audit.service.js';
import { isValidId } from '../utils/id.js';

const day = "(statement_timestamp() AT TIME ZONE 'Asia/Karachi')::date";
const eligible = `r.role_name='Field Technician' AND u.is_active AND u.account_status='active'
  AND u.archived_at IS NULL`;
const columns = 'crew_id,crew_code,crew_name,home_service_area_id,is_active,xmin::text AS revision';
export const grants = {
  create:'create', update:'update', deactivate:'deactivate', add_member:'manage_members',
  end_member:'manage_members', assign_leader:'assign_leader',
};

export function fail(status=400) {
  throw Object.assign(new Error('Crew request rejected.'),{status});
}

async function authorized(m,user,key,lock) {
  return user.role.role_name==='Administrator' && user.permissions.includes(key) &&
    hasRoleGrant(m,user.user_id,key,'Administrator',lock);
}

async function crew(m,id,lock=false) {
  const [row] = await m.query(`SELECT ${columns} FROM crews WHERE crew_id=$1 ${lock?'FOR UPDATE':''}`,[id]);
  if (!row) fail(404);
  return row;
}

export function options(user,id) {
  return db.transaction('REPEATABLE READ',async m => {
    if (!await authorized(m,user,'crews.read',false)) fail(403);
    const actions = [];
    for (const key of new Set(Object.values(grants))) {
      if (await authorized(m,user,'crews.'+key,false)) actions.push(key);
    }
    if (!actions.length || (!id && !actions.includes('create'))) fail(403);
    const [dates] = await m.query(`SELECT ${day}::text AS today,(${day}-1)::text AS yesterday`);
    const data = {...dates,actions,crew:id ? await crew(m,id) : null};
    if (actions.includes(id?'update':'create') && await authorized(m,user,'service_areas.read',false)) {
      data.areas = await m.query('SELECT service_area_id,area_name FROM service_areas WHERE is_active ORDER BY area_name');
    }
    if (id && (actions.includes('manage_members') || actions.includes('assign_leader'))) {
      data.members = await m.query(`SELECT cm.crew_membership_id,cm.valid_from::text,cm.valid_to::text,
        cm.is_crew_leader,u.full_name,(${eligible} AND p.employment_status='active') AS eligible
        FROM crew_memberships cm JOIN users u ON u.user_id=cm.technician_id JOIN roles r USING(role_id)
        JOIN technician_profiles p USING(technician_id)
        WHERE cm.crew_id=$1 AND (cm.valid_to IS NULL OR cm.valid_to>=${day})
        ORDER BY cm.valid_from,u.full_name`,[id]);
      if (actions.includes('manage_members')) {
        data.technicians = await m.query(`SELECT u.user_id,u.full_name,u.employee_no FROM users u
          JOIN roles r USING(role_id) LEFT JOIN technician_profiles p ON p.technician_id=u.user_id
          WHERE ${eligible} AND (p.technician_id IS NULL OR p.employment_status='active')
          ORDER BY u.full_name,u.user_id`);
      }
    }
    return data;
  });
}

function date(value) {
  if (typeof value!=='string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10)!==value) fail();
}

function validate(action,b) {
  const keys = {
    create:['crew_code','crew_name','home_service_area_id'],deactivate:[],
    add_member:['technician_id','valid_from','valid_to'],end_member:['valid_to'],assign_leader:['membership_id'],
  };
  const required = keys[action==='update'?'create':action];
  if (!b || typeof b!=='object' || Array.isArray(b) || Object.keys(b).length!==required.length ||
      required.some(k=>!Object.hasOwn(b,k))) fail();
  if (action==='create' || action==='update') {
    if (!isValidId(b.home_service_area_id)) fail();
    for (const [key,n] of [['crew_name',100],['crew_code',40]]) {
      const v = b[key];
      if (typeof v!=='string' || !v.trim() || !v.isWellFormed() || /\p{Cc}/u.test(v) || [...v.trim()].length>n) fail();
    }
  } else if (action==='add_member') {
    if (!isValidId(b.technician_id)) fail();
    date(b.valid_from);
    if (b.valid_to!==null) {
      date(b.valid_to);
      if (b.valid_to<b.valid_from) fail();
    }
  } else if (action==='end_member') date(b.valid_to);
  else if (action==='assign_leader' && !isValidId(b.membership_id)) fail();
}

async function technician(m,uid,create,audit) {
  const [user] = await m.query(`SELECT u.user_id FROM users u JOIN roles r USING(role_id)
    WHERE u.user_id=$1 AND ${eligible} FOR UPDATE OF u FOR SHARE OF r`,[uid]);
  if (!user) fail(409);
  const [profile] = await m.query('SELECT employment_status FROM technician_profiles WHERE technician_id=$1 FOR UPDATE',[uid]);
  if (profile?.employment_status==='active') return;
  if (profile || !create) fail(409);
  await m.query('INSERT INTO technician_profiles(technician_id) VALUES ($1)',[uid]);
  await audit('create_profile',uid);
}

async function idle(m,id) {
  const [busy] = await m.query(`SELECT 1 FROM crew_assignments WHERE crew_id=$1 AND assignment_status IN ('Pending','Accepted')
    UNION ALL SELECT 1 FROM work_orders WHERE crew_id=$1 AND status<>'Completed'
    UNION ALL SELECT 1 FROM asset_inspections WHERE crew_id=$1 AND status<>'Completed' LIMIT 1`,[id]);
  if (busy) fail(409);
}

async function addMember(m,id,b,today,audit) {
  if (b.valid_from<today) fail();
  // The user and profile locks also serialize first memberships across different crews.
  await technician(m,b.technician_id,true,audit);
  const [overlap] = await m.query(`SELECT 1 FROM crew_memberships WHERE technician_id=$1
    AND daterange(valid_from,valid_to,'[]') && daterange($2::date,$3::date,'[]') LIMIT 1`,
  [b.technician_id,b.valid_from,b.valid_to]);
  if (overlap) fail(409);
  await m.query('INSERT INTO crew_memberships(crew_id,technician_id,valid_from,valid_to) VALUES ($1,$2,$3,$4)',
    [id,b.technician_id,b.valid_from,b.valid_to]);
}

async function endMember(m,user,id,member,end,yesterday) {
  const [row] = await m.query(`SELECT technician_id,is_crew_leader,valid_from::text,valid_to::text
    FROM crew_memberships WHERE crew_id=$1 AND crew_membership_id=$2 FOR UPDATE`,[id,member]);
  if (!row) fail(404);
  if (row.is_crew_leader && !await authorized(m,user,'crews.assign_leader',true)) fail(403);
  if (end<yesterday || end<row.valid_from || (row.valid_to && end>=row.valid_to)) fail(409);
  await m.query('SELECT technician_id FROM technician_profiles WHERE technician_id=$1 FOR UPDATE',[row.technician_id]);
  await idle(m,id);
  await m.query('UPDATE crew_memberships SET valid_to=$1 WHERE crew_membership_id=$2',[end,member]);
}

async function lead(m,id,member,today) {
  const rows = await m.query(`SELECT crew_membership_id,technician_id,is_crew_leader,valid_from::text,valid_to::text
    FROM crew_memberships WHERE crew_id=$1 AND (valid_to IS NULL OR valid_to >= $2)
    ORDER BY technician_id FOR UPDATE`,[id,today]);
  const target = rows.find(r=>r.crew_membership_id===member);
  if (!target) fail(404);
  if (target.valid_from>today || target.is_crew_leader) fail(409);
  const leaders = rows.filter(r=>r.is_crew_leader);
  if (leaders.length>1 || leaders.some(r=>r.valid_from>today)) fail(409);
  await technician(m,target.technician_id,false);
  const [duplicate] = await m.query(`SELECT 1 FROM crew_memberships WHERE technician_id=$1
    AND crew_membership_id<>$2 AND daterange(valid_from,valid_to,'[]') && daterange($3::date,$4::date,'[]')`,
  [target.technician_id,member,today,target.valid_to]);
  if (duplicate) fail(409);
  for (const row of [...leaders,target]) {
    if (row.valid_from===today) {
      await m.query('UPDATE crew_memberships SET is_crew_leader=$1 WHERE crew_membership_id=$2',
        [row===target,row.crew_membership_id]);
    } else {
      await m.query('UPDATE crew_memberships SET valid_to=$1::date-1 WHERE crew_membership_id=$2',
        [today,row.crew_membership_id]);
      await m.query(`INSERT INTO crew_memberships(crew_id,technician_id,is_crew_leader,valid_from,valid_to)
        VALUES ($1,$2,$3,$4,$5)`,[id,row.technician_id,row===target,today,row.valid_to]);
    }
  }
}

export async function changeCrew(user,action,id,member,expected,b) {
  validate(action,b);
  try {
    return await db.transaction(async m => {
      const requireGrant = async key => { if (!await authorized(m,user,key,true)) fail(403); };
      await requireGrant('crews.read');
      await requireGrant('crews.'+grants[action]);
      const current = id && await crew(m,id,true);
      if (current && (!current.is_active || expected!=='"'+current.revision+'"')) fail(409);
      const audit = (name,userId) => writeAudit(m,{action:'crews.'+name,crewId:id,userId,actorId:user.user_id});
      const [{today,yesterday}] = await m.query(`SELECT ${day}::text AS today,(${day}-1)::text AS yesterday`);
      if (action==='create' || action==='update') {
        await requireGrant('service_areas.read');
        const [area] = await m.query('SELECT service_area_id FROM service_areas WHERE service_area_id=$1 AND is_active FOR SHARE',
          [b.home_service_area_id]);
        if (!area) fail(409);
        const values = [b.crew_code.trim(),b.crew_name.trim(),area.service_area_id];
        if (current) {
          if (current.home_service_area_id!==area.service_area_id) await idle(m,id);
          await m.query('UPDATE crews SET crew_code=$1,crew_name=$2,home_service_area_id=$3 WHERE crew_id=$4',[...values,id]);
        } else {
          const [saved] = await m.query('INSERT INTO crews(crew_code,crew_name,home_service_area_id) VALUES ($1,$2,$3) RETURNING crew_id',values);
          id = saved.crew_id;
        }
      } else if (action==='deactivate') {
        await idle(m,id);
        const [future] = await m.query('SELECT 1 FROM crew_memberships WHERE crew_id=$1 AND valid_from>$2 LIMIT 1',[id,today]);
        if (future) fail(409);
        const open = await m.query('SELECT is_crew_leader FROM crew_memberships WHERE crew_id=$1 AND (valid_to IS NULL OR valid_to>$2)',[id,today]);
        if (open.length) await requireGrant('crews.manage_members');
        if (open.some(r=>r.is_crew_leader)) await requireGrant('crews.assign_leader');
        await m.query('UPDATE crew_memberships SET valid_to=$2 WHERE crew_id=$1 AND (valid_to IS NULL OR valid_to>$2)',[id,today]);
        await m.query('UPDATE crews SET is_active=false WHERE crew_id=$1',[id]);
      } else {
        if (action==='add_member') await addMember(m,id,b,today,audit);
        if (action==='end_member') await endMember(m,user,id,member,b.valid_to,yesterday);
        if (action==='assign_leader') await lead(m,id,b.membership_id,today);
        // Bump the crew revision for roster changes without adding a schema column.
        await m.query('UPDATE crews SET crew_name=crew_name WHERE crew_id=$1',[id]);
      }
      await audit(action);
      return crew(m,id);
    });
  } catch (error) {
    if (['23505','40P01','40001','23P01'].includes(error.code)) fail(409);
    throw error;
  }
}
