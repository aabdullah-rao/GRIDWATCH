import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { checkBootstrapConfig, checkConnection, promptForAccount } from '../src/database/bootstrap-admin.js';
import { validateAccount, createEmployee, ProvisioningError } from '../src/services/provisioning.service.js';
import { validCredentials } from '../src/services/auth.service.js';

const input = {
  full_name: ' Test Name ', email: ' Staff@example.test ', password: randomUUID(),
  role_name: 'Field Technician',
};

test('new account policy counts Unicode code points and bytes without changing login', () => {
  const character = '\u{1F510}';
  const check = password => validateAccount({ ...input, password });
  assert.throws(() => check(character.repeat(14)), ProvisioningError);
  check(character.repeat(15));
  check(character.repeat(256));
  assert.throws(() => check(character.repeat(256) + 'x'), ProvisioningError);
  assert.ok(validCredentials(input.email, 'short'));
  assert.throws(() => check('short'), ProvisioningError);
  const details = validateAccount(input);
  assert.equal(details.email, 'Staff@example.test');
  assert.equal(details.full_name, 'Test Name');
  assert.ok(!('password' in details));
});

test('field allowlist, exact roles and column constraints', () => {
  validateAccount({ ...input, full_name: 'x'.repeat(120), phone: '1'.repeat(30), employee_no: 'e'.repeat(30) });
  for (const change of [
    { full_name: '' }, { full_name: 'x'.repeat(121) }, { phone: '1'.repeat(31) },
    { employee_no: 'e'.repeat(31) }, { phone: 123 }, { email: 'bad' },
    { email: 'e'.repeat(255) + '@example.test' }, { password: null }, { password: ' '.repeat(15) },
    { role_name: 'Dispatcher ' }, { role_name: 'dispatcher' }, { role_name: 'Unknown' },
    { role_id: '1' }, { account_status: 'active' }, { is_active: true }, { permissions: [] },
    { password_hash: 'ignored' }, { is_admin: true },
  ]) assert.throws(() => validateAccount({ ...input, ...change }), ProvisioningError);
  assert.throws(() => createEmployee({ ...input, role_name: 'Administrator' }), { status: 403 });
});

test('bootstrap refuses noninteractive, remote, wrong database and non-development use', () => {
  const config = { NODE_ENV: 'development', DB_HOST: 'localhost', DB_NAME: 'gridwatch' };
  checkBootstrapConfig(config, true, []);
  assert.throws(() => checkBootstrapConfig(config, false, []));
  assert.throws(() => checkBootstrapConfig(config, true, ['unexpected']));
  for (const change of [{ NODE_ENV: 'production' }, { DB_NAME: 'other' }, { DB_HOST: 'remote' }]) {
    assert.throws(() => checkBootstrapConfig({ ...config, ...change }, true, []));
  }
  const connection = { database: 'gridwatch', server: '::1', client: '::1' };
  checkConnection(connection);
  for (const change of [{ server: '192.0.2.1' }, { client: '192.0.2.2' }, { database: 'other' }]) {
    assert.throws(() => checkConnection({ ...connection, ...change }));
  }
});

test('simulated terminal hides password and confirmation and restores raw mode', async () => {
  const stdin = new PassThrough();
  stdin.setRawMode = value => { stdin.isRaw = value; };
  const stdout = new PassThrough();
  let output = '';
  stdout.on('data', chunk => { output += chunk; });
  const pending = promptForAccount({ stdin, stdout });
  const secret = randomUUID();
  for (const line of ['CREATE ADMIN ON gridwatch', 'Example', 'test@example.test', secret, secret]) {
    await setImmediate();
    stdin.write(line + '\r');
  }
  const result = await pending;
  await setImmediate();
  assert.ok(result.password === secret);
  assert.ok(output.includes('Confirm password (hidden)'));
  assert.ok(!output.includes(secret));
  assert.ok(!stdin.isRaw);
});
