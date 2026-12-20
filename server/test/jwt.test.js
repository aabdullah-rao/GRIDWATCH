import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { SignJWT } from 'jose';
import env from '../src/config/env.js';
import { signToken, verifyToken, validateAuthConfig } from '../src/utils/jwt.js';

const key = randomBytes(32);
Object.assign(env, {
  JWT_SECRET: key.toString('hex'), JWT_ISSUER: 'test-api', JWT_AUDIENCE: 'test-client',
  FRONTEND_URL: 'https://app.example.test', LOGIN_WINDOW_SECONDS: 60, LOGIN_RATE_LIMIT: 5,
});

test('startup rejects missing, short or repeated keys and invalid configuration', () => {
  validateAuthConfig();
  for (const overrides of [
    { JWT_SECRET: undefined }, { JWT_SECRET: randomBytes(31).toString('hex') },
    { JWT_SECRET: '00'.repeat(32) }, { JWT_ISSUER: '' }, { JWT_AUDIENCE: '' },
    { FRONTEND_URL: '*' }, { LOGIN_RATE_LIMIT: 0 },
  ]) {
    const saved = { ...env };
    Object.assign(env, overrides);
    try {
      assert.throws(validateAuthConfig);
    } finally {
      Object.assign(env, saved);
    }
  }
});

test('HS256 verifies only the issued access token profile', async () => {
  const token = await signToken('42');
  const claims = await verifyToken(token);
  assert.equal(claims.sub, '42');
  assert.equal(claims.exp - claims.iat, 900);
  assert.notEqual(claims.jti, (await verifyToken(await signToken('42'))).jti);
  const [head, body, sig] = token.split('.');
  await assert.rejects(verifyToken([head, body, (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1)].join('.')));
  await assert.rejects(verifyToken(head + '.' + body + '.'));
  const now = Math.floor(Date.now() / 1000);
  for (const change of [
    { iat: now - 901, exp: now - 1 }, { iat: now + 60, exp: now + 960 },
    { exp: now + 3600 }, { sub: 42 }, { sub: '0' }, { jti: undefined },
    { jti: 'bad' }, { iss: 'wrong' }, { aud: 'wrong' }, { role: 'admin' },
  ]) {
    const invalid = await new SignJWT({ ...claims, ...change })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' }).sign(key);
    await assert.rejects(verifyToken(invalid));
  }
  const other = await new SignJWT(claims).setProtectedHeader({ alg: 'HS384', typ: 'JWT' }).sign(key);
  await assert.rejects(verifyToken(other));
});
