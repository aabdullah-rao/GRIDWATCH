import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import test from 'node:test';
import dotenv from 'dotenv';

Object.assign(process.env, {
  NODE_ENV: 'production', FRONTEND_URL: 'https://gridwatch.example',
  DB_SSL: 'true', SERVE_CLIENT: 'true', TRUST_ONE_PROXY: 'false', LOGIN_RATE_LIMIT: '1',
});
const { default: db } = await import('../src/config/data-source.js');
const { default: app } = await import('../src/app.js');
const { cookieOptions } = await import('../src/utils/auth-cookie.js');

test('verified TLS, production cookies and strict settings', async t => {
  assert.deepEqual(db.options.ssl, { rejectUnauthorized: true });
  assert.deepEqual(cookieOptions(), { secure: true, httpOnly: true, sameSite: 'lax', path: '/api' });
  assert.equal(app.get('trust proxy'), false);
  const flags = ['DB_SSL', 'SERVE_CLIENT', 'TRUST_ONE_PROXY'];
  t.mock.method(dotenv, 'config', () => ({}));
  const saved = flags.map(key => process.env[key]);
  try {
    for (const key of flags) delete process.env[key];
    const { default: defaults } = await import('../src/config/env.js?defaults');
    for (const key of flags) assert.equal(defaults[key], false);
  } finally {
    flags.forEach((key, index) => { process.env[key] = saved[index]; });
  }
  for (const key of flags) {
    const original = process.env[key];
    process.env[key] = '1';
    try {
      await assert.rejects(import('../src/config/env.js?' + key), new RegExp(key));
    } finally {
      process.env[key] = original;
    }
  }
});

test('frontend serving preserves JSON errors and login protections', async t => {
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const request = (path, options) => fetch('http://127.0.0.1:' + server.address().port + path, options);
  for (const path of ['/api', '/api/unknown', '/API/unknown', '/assets/missing.js']) {
    const response = await request(path, { headers: { Accept: 'text/html' } });
    assert.equal(response.status, 404);
    assert.equal((await response.json()).success, false);
  }
  const headers = { 'Content-Type': 'application/json', 'X-GridWatch-Request': '1' };
  const login = () => request('/api/auth/login', { method: 'POST', headers, body: '{' });
  assert.equal((await login()).status, 403);
  headers.Origin = process.env.FRONTEND_URL;
  headers['X-Forwarded-For'] = '192.0.2.1';
  const malformed = await login();
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).message, 'Invalid request.');
  headers['X-Forwarded-For'] = '192.0.2.2';
  assert.equal((await login()).status, 429);

  await t.test('built SPA and same-origin theme script', {
    skip: !existsSync(new URL('../../client/dist/index.html', import.meta.url)) && 'Build client first',
  }, async () => {
    const page = await request('/dashboard/details');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
    assert.match(await page.text(), /src="\/theme-init.js"/);
    assert.match((await request('/theme-init.js')).headers.get('content-type'), /javascript/);
  });
});
