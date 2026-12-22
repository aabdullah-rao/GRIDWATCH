import { randomBytes, createHash } from 'node:crypto';
import db from '../config/data-source.js';
import { validEmail } from './auth.service.js';
import { createEmployee, isStaffRole, ProvisioningError } from './provisioning.service.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { writeAudit } from './audit.service.js';

const digest = token => createHash('sha256').update(token).digest();
const table = 'employee_registration_requests';
export const reviewKeys = ['users.read','users.create','users.assign_role'];

export function fail(status=400) {
  throw Object.assign(new Error('Registration unavailable.'),{status});
}

function fields(input,keys) {
  if (!input || typeof input!=='object' || Array.isArray(input) ||
      Object.keys(input).length!==keys.length || keys.some(key=>!Object.hasOwn(input,key))) fail();
}

async function staffRole(m,name) {
  if (!isStaffRole(name)) fail();
  const [role] = await m.query('SELECT role_id FROM roles WHERE role_name=$1 FOR SHARE',[name]);
  if (!role) fail();
  return role.role_id;
}

async function reviewer(m,id,lock=true) {
  for (const key of reviewKeys) {
    if (!await hasRoleGrant(m,id,key,'Administrator',lock)) fail(403);
  }
}

export function requestAccount(body) {
  fields(body,['full_name','email','role_name']);
  const {full_name,email,role_name} = body;
  if (!validEmail(email) || !email.isWellFormed() || typeof full_name!=='string' || !full_name.isWellFormed() ||
      !full_name.trim() || [...full_name.trim()].length>120 || /\p{Cc}/u.test(full_name)) fail();
  return db.transaction(async m => {
    const role = await staffRole(m,role_name);
    const address = email.trim();
    await m.query(`UPDATE ${table} SET status='Expired',token_hash=NULL,updated_at=clock_timestamp()
      WHERE email=$1 AND status='Approved' AND expires_at<=clock_timestamp()`,[address]);
    // Both existing accounts and concurrent duplicate requests get the same public response.
    await m.query(`INSERT INTO ${table}(full_name,email,requested_role_id)
      SELECT $1::varchar,$2::varchar,$3::bigint WHERE NOT EXISTS (SELECT 1 FROM users WHERE email=$2)
      ON CONFLICT DO NOTHING`,[full_name.trim(),address,role]);
  });
}

export function requests(actor,query) {
  const {page='1',status='Pending'} = query;
  if (Object.keys(query).some(k=>!['page','status'].includes(k)) ||
      typeof page!=='string' || !/^[1-9]\d{0,5}$/.test(page) ||
      !['Pending','Approved','Expired','Completed','Rejected','Revoked'].includes(status)) fail();
  return db.transaction('REPEATABLE READ',async m => {
    await reviewer(m,actor,false);
    const rows = await m.query(`SELECT q.request_id,q.full_name,q.email,r.role_name AS requested_role,
      a.role_name AS approved_role,q.created_at,q.expires_at,q.used_at
      FROM ${table} q JOIN roles r ON r.role_id=q.requested_role_id LEFT JOIN roles a ON a.role_id=q.approved_role_id
      WHERE CASE WHEN q.status='Approved' AND q.expires_at<=now() THEN 'Expired' ELSE q.status END=$1
      ORDER BY q.request_id DESC LIMIT 21 OFFSET $2`,[status,(Number(page)-1)*20]);
    return {requests:rows.slice(0,20),hasMore:rows.length>20};
  });
}

export function decide(actor,id,action,body) {
  fields(body,action==='approve'?['role_name']:[]);
  return db.transaction(async m => {
    await reviewer(m,actor);
    const [row] = await m.query(`SELECT status,email FROM ${table} WHERE request_id=$1 FOR UPDATE`,[id]);
    if (!row) fail(404);
    if (row.status!==(action==='revoke'?'Approved':'Pending')) fail(409);
    let invitation = null;
    if (action==='approve') {
      const role = await staffRole(m,body.role_name);
      if ((await m.query('SELECT 1 FROM users WHERE email=$1',[row.email])).length) fail(409);
      const token = randomBytes(32).toString('hex');
      const [saved] = await m.query(`WITH approved AS (UPDATE ${table} SET status='Approved',approved_role_id=$2,
        approved_by=$3,approved_at=statement_timestamp(),updated_at=statement_timestamp(),token_hash=$4,
        expires_at=statement_timestamp()+interval '24 hours' WHERE request_id=$1 RETURNING expires_at)
        SELECT * FROM approved`,[id,role,actor,digest(token)]);
      invitation = {token,expires_at:saved.expires_at};
    } else {
      await m.query(`UPDATE ${table} SET status=$2,token_hash=NULL,updated_at=clock_timestamp()
        WHERE request_id=$1`,[id,action==='reject'?'Rejected':'Revoked']);
    }
    await writeAudit(m,{action:'registration.'+action,actorId:actor,requestId:id});
    return invitation;
  });
}

export async function complete(body) {
  fields(body,['token','email','password','role_name']);
  const {token,email,password,role_name} = body;
  if (typeof token!=='string' || !/^[a-f0-9]{64}$/.test(token) || !validEmail(email) ||
      !email.isWellFormed() || !isStaffRole(role_name)) fail();
  try {
    await db.transaction(async m => {
      const [row] = await m.query(`SELECT q.request_id,q.full_name,q.email,q.approved_by FROM ${table} q
        JOIN roles r ON r.role_id=q.approved_role_id
        WHERE q.status='Approved' AND q.token_hash=$1 AND q.email=$2 AND r.role_name=$3
        AND q.expires_at>clock_timestamp() FOR UPDATE OF q FOR SHARE OF r`,[digest(token),email.trim(),role_name]);
      if (!row) fail();
      await reviewer(m,row.approved_by);
      const user = await createEmployee({full_name:row.full_name,email:row.email,password,role_name},m,row.approved_by,true);
      const result = await m.query(`WITH consumed AS (UPDATE ${table} SET status='Completed',token_hash=NULL,
        used_at=clock_timestamp(),updated_at=clock_timestamp(),account_id=$2
        WHERE request_id=$1 AND status='Approved' AND expires_at>clock_timestamp() RETURNING request_id)
        SELECT * FROM consumed`,[row.request_id,user.user_id]);
      if (!result.length) fail();
      await writeAudit(m,{action:'registration.complete',actorId:user.user_id,requestId:row.request_id});
    });
  } catch (error) {
    if (error instanceof ProvisioningError || error.status===403) fail();
    throw error;
  }
}
