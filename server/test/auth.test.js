import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import db from '../src/config/data-source.js';
import User from '../src/database/entities/user.entity.js';
import { verifyCredentials } from '../src/services/auth.service.js';
import { hashPassword, verifyPassword } from '../src/utils/password.js';

const password = ' ' + randomUUID() + ' ';
const email = 'staff@example.test';

test('Argon2id uses independent salts and preserves password whitespace', async () => {
  const hash = await hashPassword(password);
  assert.ok(hash.startsWith('$argon2id$') && hash.length <= 255);
  assert.ok(hash !== await hashPassword(password));
  assert.equal(await verifyPassword(hash, password), true);
  assert.equal(await verifyPassword(hash, password.trim()), false);
  assert.equal(await verifyPassword('$argon2id$broken', password), false);
  assert.equal(await verifyPassword(null, password), false);
  await assert.rejects(hashPassword('  '), TypeError);
});

test('password limit counts UTF-8 bytes and preserves the entire input', async t => {
  const lookup = t.mock.method(db, 'getRepository', () => assert.fail('Unexpected lookup'));
  for (const limit of ['a'.repeat(1024), '\u{1F510}'.repeat(256)]) {
    const hash = await hashPassword(limit);
    assert.equal(await verifyPassword(hash, limit), true);
    assert.equal(await verifyPassword(hash, limit.slice(0, -4)), false);
    const oversized = limit + ' ';
    await assert.rejects(hashPassword(oversized), TypeError);
    assert.equal(await verifyPassword(hash, oversized), false);
    assert.equal(await verifyCredentials(email, oversized), null);
  }
  assert.equal(lookup.mock.callCount(), 0);
});

test('invalid inputs fail before repository access', async t => {
  const lookup = t.mock.method(db, 'getRepository', () => assert.fail('Unexpected lookup'));
  for (const value of [null, undefined, {}, 123, '', '   ']) {
    assert.equal(await verifyCredentials(value, password), null);
    assert.equal(await verifyCredentials(email, value), null);
  }
  for (const value of ['invalid', 'a@@b.test', 'a b@example.test', 'a'.repeat(255) + email]) {
    assert.equal(await verifyCredentials(value, password), null);
  }
  assert.equal(lookup.mock.callCount(), 0);
});

test('authentication query and account checks', async t => {
  // Build PostgreSQL SQL locally and replace only query execution.
  await db.buildMetadatas();
  const repo = db.getRepository(User);
  const query = repo.createQueryBuilder('u');
  assert.ok(!query.getSql().includes('password_hash'));
  const active = {
    user_id: '1', full_name: 'Test Staff', email,
    role: { role_id: '2', role_name: 'Dispatcher', description: 'internal' },
    password_hash: await hashPassword(password), phone: 'private',
    account_status: 'active', is_active: true, archived_at: null,
  };
  let fixture = active;
  t.mock.method(Object.getPrototypeOf(query), 'getOne', async function () {
    const [sql, params] = this.getQueryAndParameters();
    assert.match(sql, /"u"\."password_hash"/);
    assert.match(sql, /INNER JOIN "roles" "role"/);
    assert.match(sql, /"role"\."role_name"/);
    assert.match(sql, /WHERE "u"\."email" = \$1/);
    assert.deepEqual(params, [email]);
    return fixture;
  });

  const result = await verifyCredentials('  ' + email + ' ', password);
  assert.ok(result && !('password_hash' in result));
  assert.deepEqual(result, {
    user_id: '1', full_name: 'Test Staff', email,
    role: { role_id: '2', role_name: 'Dispatcher' },
  });
  assert.equal(await verifyCredentials(email, randomUUID()), null);
  for (const change of [
    { account_status: 'inactive' }, { account_status: 'locked' },
    { is_active: false }, { archived_at: new Date() }, { password_hash: 'invalid' },
  ]) {
    fixture = { ...active, ...change };
    assert.equal(await verifyCredentials(email, password), null);
  }
  fixture = null;
  assert.equal(await verifyCredentials(email, password), null);
});
