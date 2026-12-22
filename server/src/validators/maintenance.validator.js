import { fail, fields, text, filters } from './work-order.validator.js';
import { isValidId } from '../utils/id.js';

function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value) || value.startsWith('0000') ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value) fail();
  return new Date(value);
}

export function advance(value, frequency, anchor) {
  const d = date(value);
  if (frequency === 'daily' || frequency === 'weekly') {
    d.setUTCDate(d.getUTCDate() + (frequency === 'daily' ? 1 : 7));
  } else {
    const months = new Map([['monthly',1],['quarterly',3],['yearly',12]]).get(frequency);
    if (!months) fail();
    d.setUTCMonth(d.getUTCMonth() + months + 1, 0);
    d.setUTCDate(Math.min(anchor, d.getUTCDate()));
  }
  if (d.getUTCFullYear() > 9999) fail();
  return d.toISOString().slice(0,10);
}

export function planInput(action, body) {
  if (action === 'generate') {
    fields(body, ['due_date','crew_id','scheduled_start','scheduled_end']);
    date(body.due_date);
    return body;
  }
  if (['pause','activate'].includes(action)) {
    fields(body, []);
    return {};
  }
  const keys = ['title','instructions','frequency','next_due','priority'];
  if (action === 'create') keys.push('asset_id','permit_required');
  fields(body, keys);
  if (action === 'create' && (!isValidId(body.asset_id) || typeof body.permit_required !== 'boolean')) fail();
  if (!['low','medium','high','critical'].includes(body.priority)) fail();
  const anchor_day = date(body.next_due).getUTCDate();
  advance(body.next_due, body.frequency, anchor_day);
  return { ...body, anchor_day, title: text(body.title,160), instructions: text(body.instructions,4000) };
}

export function planFilters({ status = '', due = '', ...rest }) {
  if (!['','Active','Paused'].includes(status) || !['','Upcoming','Today','Overdue'].includes(due)) fail();
  return { ...filters(rest), status, due };
}
