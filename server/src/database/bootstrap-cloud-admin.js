import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { checkServerIdentity } from 'node:tls';

const role = 'gridwatch_provisioner';
const endpoint = /^ep-[a-z0-9-]{1,60}[a-z0-9](?:\.[a-z0-9-]{1,63})+\.(?:aws|azure)\.neon\.tech$/;
const identifier = /^[a-z_][a-z0-9_]{0,62}$/;

class Refusal extends Error {}

// Run before importing any application module that loads dotenv.
export function cloudTarget(env, { stdin, stdout }, args) {
  if (args.length || !stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== 'function') {
    throw new Refusal('Use an interactive terminal without arguments.');
  }
  const { DB_HOST: host, DB_NAME: database, PROVISION_OPERATOR: operator } = env;
  if (!host || host.length > 253 || !endpoint.test(host) || host.includes('-pooler.') ||
      host !== env.PROVISION_EXPECTED_HOST || !database || !identifier.test(database) ||
      database !== env.PROVISION_EXPECTED_DATABASE || env.DB_USER !== role ||
      !env.DB_PASSWORD?.trim() || env.DB_PORT !== '5432' || env.DB_SSL !== 'true' ||
      env.NODE_TLS_REJECT_UNAUTHORIZED === '0' || env.PGOPTIONS ||
      !operator || !/^[a-zA-Z0-9_.-]{1,64}$/.test(operator)) {
    throw new Refusal('Missing or unsafe provisioning settings. Check DEPLOYMENT.md.');
  }
  return { host, database, operator };
}

export async function verifySession(runner, target) {
  const client = await runner.connect();
  const socket = client.connection?.stream;
  if (client.host !== target.host || socket?.encrypted !== true || socket.authorized !== true ||
      socket.destroyed || checkServerIdentity(target.host, socket.getPeerCertificate())) {
    throw new Refusal('Verified Neon TLS connection required.');
  }
  const [row] = await runner.query(
    'SELECT current_database() AS db, current_user AS effective_role, session_user AS login_role'
  );
  if (row?.db !== target.database || row.effective_role !== role || row.login_role !== role) {
    throw new Refusal('Connected database or role differs from the approved target.');
  }
}

export async function promptCloudAccount({ stdin, stdout }, target) {
  // Discard readline's echo, including redraws and pasted input. Write only fixed prompts.
  const output = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const terminal = createInterface({ input: stdin, output, terminal: true, historySize: 0 });
  const cancel = new AbortController();
  terminal.once('SIGINT', () => cancel.abort());
  terminal.once('close', () => cancel.abort());
  const ask = label => {
    stdout.write(label);
    return terminal.question('', { signal: cancel.signal });
  };
  try {
    if (!stdin.isRaw) throw new Refusal('Hidden terminal input required.');
    const phrase = `CREATE ADMIN ON ${target.host}/${target.database} AS ${role}`;
    if (await ask(`All input hidden. Type exactly: ${phrase}\n> `) !== phrase) {
      throw new Refusal('Target confirmation declined.');
    }
    const full_name = await ask('\nFull name: ');
    const email = await ask('\nEmail: ');
    const password = await ask('\nPassword (hidden): ');
    if (await ask('\nConfirm password (hidden): ') !== password) {
      throw new Refusal('Passwords do not match.');
    }
    return { full_name, email, password };
  } finally {
    terminal.close();
    stdout.write('\n');
  }
}

async function main() {
  const target = cloudTarget(process.env, process, process.argv.slice(2));
  const { default: db } = await import('../config/data-source.js');
  const { createFirstAdmin, ProvisioningError } = await import('../services/provisioning.service.js');
  if (db.options.host !== target.host || db.options.database !== target.database ||
      db.options.username !== role || db.options.ssl?.rejectUnauthorized !== true) {
    throw new Refusal('Unexpected database configuration.');
  }
  db.setOptions({ extra: { max: 1, connectionTimeoutMillis: 15000, options: '-c search_path=public' },
    poolErrorHandler: () => console.error('Provisioning connection interrupted.') });
  try {
    await db.initialize();
    const runner = db.createQueryRunner();
    try {
      await verifySession(runner, target);
      const account = await promptCloudAccount(process, target);
      await verifySession(runner, target);
      const user = await createFirstAdmin(runner.manager, account);
      console.info(JSON.stringify({ event: 'cloud-admin.created', ...target,
        user_id: user.user_id, timestamp: new Date().toISOString() }));
    } finally {
      await runner.release();
    }
  } catch (error) {
    if (error instanceof ProvisioningError) throw new Refusal(error.message);
    throw error;
  } finally {
    if (db.isInitialized) await db.destroy();
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Refusal ? error.message : 'Provisioning interrupted. Verify state before retrying.');
    process.exitCode = 1;
  }
}
