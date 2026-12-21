import express from 'express';

const parsed = Symbol('outageJsonParsed');

// Express treats a zero-byte JSON entity as {}. Check decoded bytes before parsing.
export const outageJson = express.json({
  limit: '16kb',
  verify(req, res, bytes) {
    if (!bytes.length) throw Object.assign(new Error('JSON required.'), { status: 400 });
    req[parsed] = true;
  },
});

export function hasEmptyJsonBody(req) {
  const { body, headers } = req;
  if (headers?.['transfer-encoding'] && !req[parsed]) return false;
  return headers?.['content-length'] !== '0' && body != null && typeof body === 'object' &&
    Object.getPrototypeOf(body) === Object.prototype && Object.keys(body).length === 0;
}
