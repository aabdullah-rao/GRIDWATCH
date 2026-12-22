import { isValidId } from '../utils/id.js';

export function fail(status = 400) {
  throw Object.assign(new Error('Invalid work order request.'), { status });
}

export function fields(input, keys) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== keys.length || keys.some(k => !Object.hasOwn(input, k))) fail();
}

export function text(value, limit) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0') || [...value.trim()].length > limit) fail();
  return value.trim();
}

export function instant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) ||
      value.startsWith('0000') || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString() !== value.replace(/(T\d\d:\d\d:\d\d)Z$/, '$1.000Z')) fail();
  return new Date(value);
}

export function validateOrder(action, body) {
  if (action === 'start') {
    if (isValidId(body?.permit_id)) {
      fields(body, ['permit_id']);
      return { permit_id: body.permit_id };
    }
    fields(body, []);
    return {};
  }
  if (action === 'progress' || action === 'complete') {
    fields(body, action === 'progress' ? ['progress', 'note'] : ['note']);
    const progress = action === 'complete' ? 100 : body.progress;
    if (!Number.isInteger(progress) || progress < 1 || (action === 'progress' && progress >= 100)) fail();
    return { progress, note: text(body.note, 4000) };
  }
  const schedule = ['crew_id', 'priority', 'scheduled_start', 'scheduled_end'];
  fields(body, action === 'create' ? [...schedule, 'title', 'instructions', 'asset_id', 'permit_required'] : schedule);
  const { crew_id, priority, asset_id, permit_required } = body;
  if (!isValidId(crew_id) || !['low','medium','high','critical'].includes(priority)) fail();
  const scheduled_start = instant(body.scheduled_start);
  const scheduled_end = instant(body.scheduled_end);
  if (scheduled_end <= scheduled_start || scheduled_end.getTime() <= Date.now()) fail();
  const data = { crew_id, priority, scheduled_start, scheduled_end };
  if (action === 'update') return data;
  if (!isValidId(asset_id) || typeof permit_required !== 'boolean') fail();
  return { ...data, asset_id, permit_required, title: text(body.title, 160), instructions: text(body.instructions, 4000) };
}

export function filters(query) {
  if (Object.keys(query).some(k => !['status','search','priority','page','limit'].includes(k))) fail();
  const { status = '', priority = '', search = '', page = '1', limit = '20' } = query;
  if (!['','Scheduled','In Progress','Completed'].includes(status) ||
      !['','low','medium','high','critical'].includes(priority) ||
      typeof search !== 'string' || search.length > 100 || search.includes('\0') ||
      ![page, limit].every(v => typeof v === 'string' && /^[1-9]\d{0,5}$/.test(v)) || Number(limit) > 100) fail();
  return { status, priority, search: search.trim(), page: Number(page), limit: Number(limit) };
}
