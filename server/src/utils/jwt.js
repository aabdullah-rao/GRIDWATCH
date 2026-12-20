import { randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import env from '../config/env.js';

export const lifetimeSeconds = 15 * 60;
const claims = ['iss', 'aud', 'sub', 'iat', 'exp', 'jti'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const validId = id => typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id) &&
  BigInt(id) <= 9223372036854775807n;

function signingKey() {
  if (!/^[a-fA-F0-9]{64}$/.test(env.JWT_SECRET ?? '') ||
      new Set(Buffer.from(env.JWT_SECRET, 'hex')).size < 16 ||
      !env.JWT_ISSUER?.trim() || !env.JWT_AUDIENCE?.trim()) {
    throw Object.assign(new Error('Invalid JWT configuration'), { code: 'INVALID_JWT_CONFIG' });
  }
  return Buffer.from(env.JWT_SECRET, 'hex');
}

export function validateAuthConfig() {
  signingKey();
  const url = new URL(env.FRONTEND_URL);
  if (url.origin !== env.FRONTEND_URL || !['https:', 'http:'].includes(url.protocol) ||
      (env.NODE_ENV === 'production' && url.protocol !== 'https:') ||
      !Number.isSafeInteger(env.LOGIN_RATE_LIMIT) || env.LOGIN_RATE_LIMIT < 1 ||
      !Number.isInteger(env.LOGIN_WINDOW_SECONDS) || env.LOGIN_WINDOW_SECONDS < 1 ||
      env.LOGIN_WINDOW_SECONDS > 2147483) {
    throw Object.assign(new Error('Invalid login configuration'), { code: 'INVALID_LOGIN_CONFIG' });
  }
}

export function signToken(userId) {
  const subject = String(userId);
  if (!validId(subject)) throw new TypeError('Invalid subject');
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(env.JWT_ISSUER).setAudience(env.JWT_AUDIENCE)
    .setSubject(subject).setJti(randomUUID())
    .setIssuedAt(now).setExpirationTime(now + lifetimeSeconds)
    .sign(signingKey());
}

export async function verifyToken(token) {
  // Reject noncanonical encodings, including changes to unused signature bits.
  if (typeof token !== 'string' || token.split('.').some(part =>
    Buffer.from(part, 'base64url').toString('base64url') !== part)) {
    throw new Error('Invalid token');
  }
  const { payload, protectedHeader } = await jwtVerify(token, signingKey(), {
    algorithms: ['HS256'], issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE,
    requiredClaims: claims, typ: 'JWT',
  });
  if (Object.keys(protectedHeader).length !== 2 || protectedHeader.typ !== 'JWT' ||
      Object.keys(payload).length !== claims.length || payload.aud !== env.JWT_AUDIENCE ||
      !validId(payload.sub) || typeof payload.jti !== 'string' || !uuid.test(payload.jti) ||
      !Number.isSafeInteger(payload.iat) || payload.iat > Date.now() / 1000 ||
      payload.exp !== payload.iat + lifetimeSeconds) {
    throw new Error('Invalid token');
  }
  return payload;
}
