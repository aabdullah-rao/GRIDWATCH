import { lookup } from 'node:dns/promises';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import db from '../config/data-source.js';
import env from '../config/env.js';
import { createFirstAdmin, logCreation, ProvisioningError } from '../services/provisioning.service.js';

const local = address => address === '127.0.0.1' || address === '::1';
const target = 'gridwatch';

function refuse(message) {
  throw new ProvisioningError(403, message);
}

export function checkBootstrapConfig(config, interactive, args) {
  if (!interactive || args.length) refuse('Use a local interactive terminal without arguments.');
  if (config.NODE_ENV !== 'development' || config.DB_NAME !== target ||
      !(local(config.DB_HOST) || config.DB_HOST === 'localhost')) {
    refuse('Bootstrap requires local development on gridwatch.');
  }
}

export function checkConnection({ database, server, client }) {
  if (database !== target || !local(server) || !local(client)) {
    refuse('Database or connection locality check failed.');
  }
}

export async function promptForAccount({ stdin, stdout }) {
  let hidden = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (hidden) done();
      else stdout.write(chunk, done);
    },
  });
  const terminal = createInterface({ input: stdin, output, terminal: true, historySize: 0 });
  const cancel = new AbortController();
  terminal.once('SIGINT', () => cancel.abort());
  terminal.once('close', () => cancel.abort());
  const ask = prompt => terminal.question(prompt, { signal: cancel.signal });
  try {
    if (!stdin.isRaw) refuse('A terminal with hidden input is required.');
    const confirmation = await ask('Verified local database gridwatch. Type CREATE ADMIN ON gridwatch to confirm: ');
    if (confirmation !== 'CREATE ADMIN ON gridwatch') refuse('Confirmation declined.');
    const full_name = await ask('Full name: ');
    const email = await ask('Email: ');
    hidden = true;
    stdout.write('Password (hidden): ');
    const password = await ask('');
    stdout.write('\nConfirm password (hidden): ');
    if (await ask('') !== password) refuse('Passwords do not match.');
    return { full_name, email, password };
  } finally {
    terminal.close();
    stdout.write('\n');
  }
}

async function main() {
  checkBootstrapConfig(env, process.stdin.isTTY && process.stdout.isTTY, process.argv.slice(2));
  const { address } = await lookup(env.DB_HOST);
  if (!local(address)) refuse('Host did not resolve to loopback.');
  db.setOptions({ host: address });
  await db.initialize();
  const runner = db.createQueryRunner();
  try {
    await runner.connect();
    const [connection] = await runner.query(
      'SELECT current_database() AS database, host(inet_server_addr()) AS server, host(inet_client_addr()) AS client'
    );
    checkConnection(connection);
    const input = await promptForAccount(process);
    const user = await createFirstAdmin(runner.manager, input);
    logCreation('local-bootstrap', user);
  } finally {
    await runner.release();
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error('Bootstrap failed.', error instanceof ProvisioningError ? error.message : 'Operation aborted.');
    process.exitCode = 1;
  } finally {
    if (db.isInitialized) await db.destroy();
  }
}
