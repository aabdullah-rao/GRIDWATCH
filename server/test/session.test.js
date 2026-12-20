import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { SignJWT } from 'jose';
import env from '../src/config/env.js';
import db from '../src/config/data-source.js';
import { signToken, verifyToken } from '../src/utils/jwt.js';

const key = randomBytes(32);
const origin = 'https://app.example.test';
Object.assign(env, {
  JWT_SECRET: key.toString('hex'), JWT_ISSUER: 'test-api', JWT_AUDIENCE: 'test-client',
  NODE_ENV: 'production', FRONTEND_URL: origin,
});
const { default: app } = await import('../src/app.js');

test('cookie rejection and logout require no database access', async t => {
  const lookup = t.mock.method(db, 'getRepository', () => assert.fail('Unexpected lookup'));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api/auth';
  const token = await signToken('42');
  const claims = await verifyToken(token);
  const signed = changes => new SignJWT({ ...claims, ...changes })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' }).sign(key);
  const expired = await signed({ iat: claims.iat - 1000, exp: claims.exp - 1000 });
  const cookie = value => 'gridwatch_access=' + value;

  await t.test('invalid cookies and invalid signed bigint subjects always return 401', async () => {
    const invalid = ['', 'malformed', '%ZZ', expired, token + 'x'];
    for (const sub of ['0', '-1', '01', '1.5', '9223372036854775808', 42]) {
      invalid.push(await signed({ sub }));
    }
    for (const value of ['other=' + token, ...invalid.map(cookie), null]) {
      const headers = { Authorization: 'Bearer ' + token };
      if (value) headers.Cookie = value;
      const res = await fetch(base + '/me', { headers });
      assert.equal(res.status, 401);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await res.json(), {
        success: false, message: 'Authentication required.', data: null,
      });
    }
  });

  const headers = { Origin: origin, 'Content-Type': 'application/json', 'X-GridWatch-Request': '1' };
  const post = requestHeaders => fetch(base + '/logout', {
    method: 'POST', headers: requestHeaders, body: '{}',
  });
  await t.test('logout refuses untrusted requests without clearing cookies', async () => {
    for (const [field, value, status] of [
      ['Origin', undefined, 403], ['Origin', origin + '.invalid', 403],
      ['X-GridWatch-Request', undefined, 403], ['X-GridWatch-Request', '0', 403],
      ['Content-Type', 'text/plain', 400],
    ]) {
      const request = { ...headers, Cookie: cookie(token) };
      if (value) request[field] = value;
      else delete request[field];
      const res = await post(request);
      assert.equal(res.status, status);
      assert.ok(!res.headers.has('set-cookie'));
      assert.equal(res.headers.get('cache-control'), 'no-store');
      await res.json();
    }
  });

  await t.test('logout expires the matching cookie even for expired or absent sessions', async () => {
    for (const value of [token, expired, 'invalid', null, null]) {
      const request = { ...headers };
      if (value) request.Cookie = cookie(value);
      const res = await post(request);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await res.json(), { success: true, message: 'Logout successful.', data: null });
      const [pair, ...flags] = res.headers.get('set-cookie').split('; ');
      assert.ok(pair === 'gridwatch_access=');
      for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/api']) {
        assert.ok(flags.includes(flag), flag);
      }
      assert.ok(!flags.some(flag => /^(domain|max-age)=/i.test(flag)));
      const expiry = flags.find(flag => flag.startsWith('Expires='));
      assert.ok(Date.parse(expiry.slice(8)) < Date.now());
    }
    assert.equal((await verifyToken(token)).sub, '42');
  });
  assert.equal(lookup.mock.callCount(), 0);
});
