import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { cloudTarget, promptCloudAccount, verifySession } from '../src/database/bootstrap-cloud-admin.js';

const host = 'ep-test-fixture-123.us-east-2.aws.neon.tech';
const role = 'gridwatch_provisioner';
const env = {
  DB_HOST: host, DB_NAME: 'fixture', DB_USER: role, DB_PASSWORD: randomUUID(),
  DB_PORT: '5432', DB_SSL: 'true', PROVISION_EXPECTED_HOST: host,
  PROVISION_EXPECTED_DATABASE: 'fixture', PROVISION_OPERATOR: 'reviewer',
};
const tty = { stdin: { isTTY: true, setRawMode() {} }, stdout: { isTTY: true } };
const target = cloudTarget(env, tty, []);

test('requires explicit settings, independent target match and a direct Neon hostname', () => {
  for (const key of Object.keys(env)) {
    assert.throws(() => cloudTarget({ ...env, [key]: undefined }, tty, []));
  }
  for (const change of [
    { DB_USER: 'postgres' }, { DB_PASSWORD: ' ' }, { DB_SSL: 'false' }, { DB_SSL: '1' },
    { DB_PORT: '5433' }, { DB_NAME: 'other' }, { PROVISION_EXPECTED_HOST: 'other' },
    { NODE_TLS_REJECT_UNAUTHORIZED: '0' }, { PGOPTIONS: '-c role=other' },
  ]) assert.throws(() => cloudTarget({ ...env, ...change }, tty, []));
  for (const name of ['localhost', '127.0.0.1', host + '.example.org', 'user@' + host,
    host.replace('123.', '123-pooler.'), host + '/db']) {
    assert.throws(() => cloudTarget({ ...env, DB_HOST: name, PROVISION_EXPECTED_HOST: name }, tty, []));
  }
  assert.throws(() => cloudTarget(env, tty, ['unexpected']));
  assert.throws(() => cloudTarget(env, { ...tty, stdout: {} }, []));
  assert.throws(() => cloudTarget(env, { ...tty, stdin: {} }, []));
});

test('CLI refuses piped input and arguments without logging secrets or loading the app', () => {
  const file = fileURLToPath(new URL('../src/database/bootstrap-cloud-admin.js', import.meta.url));
  const marker = randomUUID();
  const result = spawnSync(process.execPath, [file, marker], { input: marker, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /interactive terminal/);
  assert.ok(!(result.stdout + result.stderr).includes(marker));
  assert.equal(result.stdout, '');
});

test('requires a live authorized TLS socket, matching certificate, database and both roles', async () => {
  const check = (stream = {}, row = {}, address = host) => verifySession({
    connect: async () => ({ host: address, connection: { stream: {
      encrypted: true, authorized: true, getPeerCertificate: () => ({ subjectaltname: 'DNS:' + host }),
      ...stream,
    } } }),
    query: async () => [{ db: 'fixture', login_role: role, effective_role: role, ...row }],
  }, target);
  await check();
  await assert.rejects(check({}, {}, 'other'));
  for (const stream of [{ encrypted: false }, { authorized: false }, { destroyed: true },
    { getPeerCertificate: () => ({ subjectaltname: 'DNS:other.example' }) }]) {
    await assert.rejects(check(stream));
  }
  for (const field of ['db', 'login_role', 'effective_role']) {
    await assert.rejects(check({}, { [field]: 'other' }));
  }
});

test('target confirmation is exact, password is confirmed, hidden and raw mode restored', async () => {
  const phrase = `CREATE ADMIN ON ${host}/fixture AS ${role}`;
  const secret = randomUUID();
  for (const lines of [['yes'], [phrase, 'Name', 'a@example.test', secret, 'different'],
    [phrase, 'Name', 'a@example.test', secret, secret]]) {
    const stdin = new PassThrough();
    stdin.setRawMode = value => { stdin.isRaw = value; };
    const stdout = new PassThrough();
    let output = '';
    stdout.on('data', chunk => { output += chunk; });
    const pending = promptCloudAccount({ stdin, stdout }, target);
    const done = lines.at(-1) === secret
      ? pending.then(account => assert.ok(account.password === secret))
      : assert.rejects(pending, /declined|do not match/);
    for (const line of lines) {
      await setImmediate();
      stdin.write(line + '\r');
    }
    await done;
    assert.ok(output.includes(phrase));
    assert.ok(!output.includes(secret) && !output.includes('a@example.test'));
    assert.equal(stdin.isRaw, false);
  }
});
