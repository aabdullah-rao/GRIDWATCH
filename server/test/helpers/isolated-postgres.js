import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { realpathSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

// Requires initdb and pg_ctl on PATH. Never inherit application connection settings.
export async function isolatedPostgres(run) {
  const host = '127.0.0.1';
  const socket = createServer().listen(0, host);
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  assert.notEqual(port, 5432);

  const root = mkdtempSync(join(tmpdir(), 'gridwatch-test-'));
  const data = join(root, 'data');
  const secret = join(root, 'password');
  const password = randomBytes(32).toString('hex');
  const database = 'gridwatch_migration_test';
  const options = { host, port, user: 'gridwatch_test', password, database,
    connectionTimeoutMillis: 5000, statement_timeout: 10000, lock_timeout: 5000 };
  const ctl = (...args) => execFileSync('pg_ctl', ['-D', data, '-w', '-t', '30', ...args],
    { windowsHide: true, stdio: 'ignore', timeout: 40000 });
  try {
    writeFileSync(secret, password, { mode: 0o600 });
    execFileSync('initdb', ['-D', data, '-U', options.user, '-A', 'scram-sha-256',
      '--pwfile', secret, '--encoding=UTF8', '--no-locale'], { windowsHide: true, timeout: 60000 });
    ctl('start', '-l', join(root, 'postgres.log'), '-o', '-h ' + host + ' -p ' + port);
    const admin = new pg.Client({ ...options, database: 'postgres' });
    try {
      await admin.connect();
      const { rows: [server] } = await admin.query('SELECT current_database() AS db, current_setting(\'data_directory\') AS dir');
      assert.equal(server.db, 'postgres');
      assert.equal(realpathSync(server.dir), realpathSync(data));
      await admin.query('CREATE DATABASE gridwatch_migration_test');
    } finally {
      await admin.end();
    }
    await run(options);
  } finally {
    // If shutdown fails, leave the directory intact for inspection.
    if (existsSync(join(data, 'postmaster.pid'))) ctl('stop', '-m', 'fast');
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
