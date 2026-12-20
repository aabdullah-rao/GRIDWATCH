import argon2 from 'argon2';

export function isValidPassword(password) {
  return typeof password === 'string' && Buffer.byteLength(password, 'utf8') <= 1024 &&
    password.trim().length > 0;
}

export async function hashPassword(password) {
  if (!isValidPassword(password)) throw new TypeError('Invalid password');
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
}

export async function verifyPassword(hash, password) {
  if (!isValidPassword(password) || typeof hash !== 'string' ||
      !hash.startsWith('$argon2id$')) return false;

  try {
    return await argon2.verify(hash, password);
  } catch {
    // Malformed stored hashes must fail closed.
    return false;
  }
}
