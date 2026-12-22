import db from '../config/data-source.js';
import { workAreas } from '../config/work-order-scopes.js';
import { isValidId } from '../utils/id.js';
import { fields, fail, text } from '../validators/work-order.validator.js';
import { writeAudit } from './audit.service.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { fieldContext } from './field-work.service.js';
import { materialOrder } from './work-order.service.js';
import { verifyExecution } from './safety-permit.service.js';

const admin = 'Administrator';
const tech = 'Field Technician';

async function scope(m, user, action, target) {
  const role = user.role.role_name;
  const managing = role === admin;
  if (![admin, tech].includes(role) || (action !== 'read' && managing === (action === 'consume'))) fail(403);
  for (const key of new Set(['read', action])) {
    if (!await hasRoleGrant(m, user.user_id, 'inventory.' + key, role, true)) fail(403);
  }
  if (managing) {
    fields(target, []);
    const ids = workAreas.get(user.user_id);
    if (!ids?.length) fail(403);
    return { ids };
  }
  if (target?.work_order_id) {
    fields(target, ['work_order_id']);
    if (!isValidId(target.work_order_id)) fail();
    const order = await materialOrder(m, user, target.work_order_id);
    return { ids: [order.service_area_id], order };
  }
  fields(target, ['outage_id', 'crew_assignment_id', 'diagnosis_id']);
  if (!Object.values(target).every(isValidId)) fail();
  const { outage_id, crew_assignment_id, diagnosis_id } = target;
  const { row, assignment } = await fieldContext(m, user, {
    outageId: outage_id, assignmentId: crew_assignment_id,
  }, 'outages.repair', true);
  if (row.current_status !== 'Repair In Progress') fail(409);
  const [repair] = await m.query(`SELECT diagnosis_id FROM outage_diagnoses
    WHERE outage_id=$1 AND crew_assignment_id=$2 AND diagnosis_id=$3
    AND repair_started_at IS NOT NULL AND btrim(repair_activity)<>'' FOR UPDATE`,
  [outage_id, crew_assignment_id, diagnosis_id]);
  if (!repair) fail(404);
  const [crew] = await m.query('SELECT home_service_area_id FROM crews WHERE crew_id=$1 AND is_active',
    [assignment.crew_id]);
  if (!crew?.home_service_area_id) fail(403);
  return { ids: [crew.home_service_area_id], diagnosis_id };
}

export function inventory(user, query) {
  return db.transaction(async m => {
    const { page = '1', ...target } = query;
    if (typeof page !== 'string' || !/^[1-9]\d{0,6}$/.test(page)) fail();
    const { ids, order, diagnosis_id } = await scope(m, user, 'read', target);
    if (order?.permit_required) await verifyExecution(m, user, order, 'progress');
    const areas = await m.query(`SELECT service_area_id,area_name FROM service_areas
      WHERE service_area_id=ANY($1::bigint[]) AND is_active ORDER BY area_name`, [ids]);
    const active = areas.map(area => area.service_area_id);
    const items = await m.query(`SELECT item_id,service_area_id,code,name,unit,balance,version
      FROM inventory_items WHERE service_area_id=ANY($1::bigint[]) ORDER BY code,item_id`, [active]);
    const managing = user.role.role_name === admin;
    const history = await m.query(`SELECT t.transaction_id,t.reference,t.kind,t.quantity,t.occurred_at,
      i.item_id,i.code,i.unit,i.service_area_id ${managing ? ',t.balance_after,t.actor_id' : ''}
      FROM material_transactions t JOIN inventory_items i USING(item_id)
      WHERE i.service_area_id=ANY($1::bigint[]) AND ($2 OR t.work_order_id=$3 OR t.diagnosis_id=$4)
      ORDER BY t.transaction_id DESC LIMIT 21 OFFSET $5`,
    [active, managing, order?.work_order_id ?? null, diagnosis_id ?? null, (page - 1) * 20]);
    return { areas, items, history: history.slice(0, 20), more: history.length > 20 };
  });
}

export async function moveStock(user, action, body) {
  const register = action === 'register';
  const consume = action === 'consume';
  const movement = ['item_id', 'reference', 'quantity', 'version'];
  fields(body, register ? ['service_area_id','code','name','unit'] : consume ? [...movement,'target'] : movement);
  try {
    return await db.transaction(async m => {
      const { ids, order, diagnosis_id } = await scope(m, user, action, consume ? body.target : {});
      let item;
      if (register) {
        const code = text(body.code, 40).toUpperCase();
        if (!isValidId(body.service_area_id) || !/^[A-Z0-9][A-Z0-9_.-]{0,39}$/.test(code)) fail();
        if (!ids.includes(body.service_area_id)) fail(403);
        [item] = await m.query(`INSERT INTO inventory_items(service_area_id,code,name,unit,created_by)
          SELECT service_area_id,$2,$3,$4,$5 FROM service_areas WHERE service_area_id=$1 AND is_active FOR SHARE
          RETURNING item_id,version,balance`, [body.service_area_id, code, text(body.name,120), text(body.unit,24), user.user_id]);
        if (!item) fail(404);
      } else {
        const { item_id, quantity, version, reference } = body;
        if (!isValidId(item_id) || typeof reference !== 'string' ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(reference) ||
          ![quantity, version].every(n => Number.isInteger(n) && n > 0 && n <= 2147483647)) fail();
        const [current] = await m.query(`SELECT i.balance,i.version FROM inventory_items i
          JOIN service_areas s USING(service_area_id) WHERE i.item_id=$1 AND s.is_active
          AND i.service_area_id=ANY($2::bigint[]) FOR UPDATE OF i FOR SHARE OF s`, [item_id, ids]);
        if (!current) fail(404);
        const balance = current.balance + (consume ? -quantity : quantity);
        if (version !== current.version || balance < 0 || balance > 2147483647) fail(409);
        [item] = await m.query(`WITH updated AS (UPDATE inventory_items SET balance=$2,version=version+1
          WHERE item_id=$1 RETURNING item_id,balance,version) SELECT * FROM updated`, [item_id, balance]);
        await m.query(`INSERT INTO material_transactions
          (reference,item_id,actor_id,kind,quantity,balance_after,work_order_id,diagnosis_id)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [reference,item_id,user.user_id,action,quantity,balance,order?.work_order_id ?? null,diagnosis_id ?? null]);
      }
      await writeAudit(m, { actorId: user.user_id, action: 'inventory.' + action, itemId: item.item_id });
      if (order?.permit_required) await verifyExecution(m, user, order, 'progress');
      return item;
    });
  } catch (error) {
    if (['23505','40P01','40001'].includes(error.code)) fail(409);
    throw error;
  }
}
