// Optional browser acceptance test; uses a fresh disposable PostgreSQL cluster.
// Run from server/ after npm ci in both server and client. See client/README.md.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { isolatedPostgres } from '../helpers/isolated-postgres.js';

const playwright = process.env.PLAYWRIGHT_MODULE || 'playwright';
const { chromium } = await import(isAbsolute(playwright) ? pathToFileURL(playwright).href : playwright);
const clientDir = fileURLToPath(new URL('../../../client/', import.meta.url));

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function waitForApp(origin, child) {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error('Vite exited before startup.');
    try { if ((await fetch(origin)).ok) return; } catch { /* Server is starting. */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Vite failed to start.');
}

async function signIn(page, email, password, role) {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.locator('#role_name').selectOption(role);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
}

test('browser authentication against real Express and PostgreSQL', async t => {
  await isolatedPostgres(async options => {
    const origin = 'http://127.0.0.1:' + await freePort();
    Object.assign(process.env, {
      NODE_ENV: 'development', DB_HOST: options.host, DB_PORT: String(options.port),
      DB_USER: options.user, DB_PASSWORD: options.password, DB_NAME: options.database,
      FRONTEND_URL: origin, JWT_SECRET: randomBytes(32).toString('hex'),
      JWT_ISSUER: 'gridwatch-test-api', JWT_AUDIENCE: 'gridwatch-test-web',
      LOGIN_RATE_LIMIT: '30',
    });
    const { default: db } = await import('../../src/config/data-source.js');
    const { seedPermissions } = await import('../../src/database/seeds/permissions.seed.js');
    const { createEmployee, createFirstAdmin } = await import('../../src/services/provisioning.service.js');
    const { default: User } = await import('../../src/database/entities/user.entity.js');
    const { default: app } = await import('../../src/app.js');
    let server, frontend, browser;
    try {
      await db.initialize();
      const [connection] = await db.query("SELECT current_database() AS db, inet_server_port() AS port");
      assert.deepEqual(connection, { db: 'gridwatch_migration_test', port: options.port });
      await db.runMigrations();
      await seedPermissions(db.manager);
      const password = randomBytes(24).toString('hex');
      const roles = ['Administrator', 'Consumer-Service Agent', 'Dispatcher', 'Field Technician',
        'Supervisor', 'Maintenance Planner'];
      const users = [];
      for (const [index, role_name] of roles.entries()) {
        const input = { full_name: 'Browser test ' + index, email: 'browser' + index + '@example.test', password, role_name };
        users.push(index === 0 ? await createFirstAdmin(db.manager, input) : await createEmployee(input, db, users[0].user_id));
      }
      server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const api = 'http://127.0.0.1:' + server.address().port + '/api';
      frontend = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1',
        '--port', new URL(origin).port, '--strictPort'], {
        cwd: clientDir, env: { ...process.env, VITE_API_BASE_URL: api }, stdio: 'ignore',
      });
      await waitForApp(origin, frontend);
      browser = await chromium.launch({ ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) });

      for (const [index, user] of users.entries()) {
        await t.test('authenticated workflow: ' + user.role.role_name, async () => {
          const context = await browser.newContext({ viewport: index === 5 ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
          try {
            const page = await context.newPage();
            await page.goto(origin + '/assets');
            await page.waitForURL('**/login');
            if (index === 0) {
              await page.getByRole('button', { name: 'Sign In', exact: true }).click();
              await page.getByText('Enter your email address.', { exact: true }).waitFor();
              await signIn(page, user.email, 'incorrect password', user.role.role_name);
              await page.getByText('Invalid email or password.', { exact: true }).waitFor();
            }
            await signIn(page, user.email, password, user.role.role_name);
            await page.waitForURL('**/assets');
            await page.getByRole('heading', { name: 'Assets Management', exact: true }).waitFor();
            await page.getByText(user.role.role_name, { exact: true }).waitFor();
            const cookies = await context.cookies(api);
            const session = cookies.find(cookie => cookie.name === 'gridwatch_access');
            assert.ok(session?.httpOnly);
            assert.equal(session.path, '/api');
            assert.equal(await page.evaluate(() => document.cookie.includes('gridwatch_access')), false);
            const browserStorage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
            assert.ok(!browserStorage.includes(password) && !browserStorage.includes(session.value));

            const response = await context.request.get(api + '/users');
            assert.equal(response.status(), user.role.role_name === 'Administrator' ? 200 : 403);
            await page.goto(origin + '/dashboard');
            await page.locator('.dashboard__cards').waitFor();
            await page.goto(origin + '/assets');
            await page.getByRole('heading', { name: 'Assets Management', exact: true }).waitFor();
            await page.reload();
            await page.getByRole('heading', { name: 'Assets Management', exact: true }).waitFor();
            await page.goto(origin + '/outages');
            if (user.role.role_name === 'Maintenance Planner') {
              await page.getByRole('heading', { name: 'Access denied' }).waitFor();
              assert.equal(await page.getByRole('link', { name: 'Outages', exact: true }).count(), 0);
            } else {
              await page.getByRole('heading', { name: 'Outages', exact: true }).first().waitFor();
            }
            await page.getByRole('button', { name: 'Sign out', exact: true }).click();
            await page.waitForURL('**/login');
            assert.ok(!(await context.cookies(api)).some(cookie => cookie.name === 'gridwatch_access'));
            await page.goto(origin + '/dashboard');
            await page.waitForURL('**/login');
          } finally { await context.close(); }
        });
      }

      await t.test('employee management from the Administrator dashboard', async () => {
        const context = await browser.newContext();
        try {
          const page = await context.newPage();
          page.setDefaultTimeout(10000);
          await page.goto(origin + '/login');
          await signIn(page, users[0].email, password, users[0].role.role_name);
          await page.getByRole('link', { name: 'Administration', exact: true }).click();
          await page.waitForURL('**/administration');
          const dialog = page.getByRole('dialog');
          const button = name => page.getByRole('button', { name, exact: true });
          const field = name => dialog.getByLabel(name, { exact: true });
          const row = page.getByRole('row').filter({ hasText: 'managed@example.test' });
          async function fillEmployee() {
            await button('Add Employee').click();
            await field('Full name').fill('Managed Employee');
            await field('Email address').fill('managed@example.test');
            await field('Employee number').fill('STAFF-99');
            await field('Phone').fill('12345');
            await field('Employee role').selectOption({ label: 'Dispatcher' });
            assert.equal(await field('Employee role').getByRole('option', { name: 'Administrator' }).count(), 0);
            await field('Initial password').fill(password);
          }
          await fillEmployee();
          await field('Initial password').fill('short');
          await button('Create employee').click();
          await dialog.getByRole('alert').waitFor();
          await field('Initial password').fill(password);
          await button('Create employee').click();
          await row.waitFor();
          await fillEmployee();
          await button('Create employee').click();
          await dialog.getByText(/already in use/).waitFor();
          await button('Cancel').click();
          await page.getByLabel('Search employees').fill('STAFF-99');
          await page.getByText(/^1 employee /).waitFor();
          await button('View Managed Employee').click();
          await dialog.getByText('12345').waitFor();
          await button('Edit employee').click();
          await field('Full name').fill('Updated Employee');
          await field('Employee role').selectOption({ label: 'Supervisor' });
          await field('Account status').selectOption('inactive');
          await button('Save changes').click();
          await row.getByText('Inactive', { exact: true }).waitFor();
          await row.getByText('Supervisor', { exact: true }).waitFor();
          await page.getByLabel('Filter by status').selectOption('active');
          await page.getByText('No matching employees').waitFor();
          await page.getByLabel('Filter by status').selectOption('inactive');
          await page.getByLabel('Filter by role').selectOption({ label: 'Supervisor' });
          await button('View Updated Employee').click();
          await button('Edit employee').click();
          await field('Account status').selectOption('active');
          await button('Save changes').click();
          await page.getByText('No matching employees').waitFor();
          await page.getByLabel('Filter by status').selectOption('active');
          await row.getByText('Active', { exact: true }).waitFor();
          await button('Sign out').click();
          await page.waitForURL('**/login');
          await signIn(page, 'managed@example.test', password, 'Supervisor');
          await page.waitForURL('**/dashboard');
          assert.equal(await page.getByRole('link', { name: 'Administration' }).count(), 0);
          await page.goto(origin + '/administration');
          await page.getByRole('heading', { name: 'Access denied' }).waitFor();
          const status = await page.evaluate(async url => (await fetch(url, { credentials: 'include' })).status,
            api + '/users');
          assert.equal(status, 403);
        } finally { await context.close(); }
      });

      await t.test('disabled account loses an existing session', async () => {
        const user = users[2];
        const context = await browser.newContext();
        try {
          const page = await context.newPage();
          await page.goto(origin + '/login');
          await signIn(page, user.email, password, user.role.role_name);
          await page.waitForURL('**/dashboard');
          await db.getRepository(User).update({ user_id: user.user_id }, { is_active: false });
          await page.reload();
          await page.waitForURL('**/login');
          await signIn(page, user.email, password, user.role.role_name);
          await page.getByText('Invalid email or password.', { exact: true }).waitFor();
        } finally { await context.close(); }
      });
    } finally {
      await browser?.close();
      if (frontend && frontend.exitCode === null) { frontend.kill(); await once(frontend, 'exit'); }
      if (server) await new Promise(resolve => server.close(resolve));
      if (db.isInitialized) await db.destroy();
    }
  });
});
