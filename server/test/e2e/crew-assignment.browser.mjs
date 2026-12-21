import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { accessCookie } from '../../src/utils/auth-cookie.js';

export async function exerciseBrowser(api, env, dispatcher, leader, reference) {
  const module = process.env.PLAYWRIGHT_MODULE;
  const { chromium } = await import(isAbsolute(module) ? pathToFileURL(module).href : module);
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = String(socket.address().port);
  await new Promise(resolve => socket.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  env.FRONTEND_URL = origin;
  const frontend = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1',
    '--port', port, '--strictPort'], { cwd: fileURLToPath(new URL('../../../client/', import.meta.url)),
    env: { ...process.env, VITE_API_BASE_URL: api }, stdio: 'ignore', windowsHide: true });
  let browser;
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (frontend.exitCode !== null) throw new Error('Vite failed to start.');
      try { if ((await fetch(origin)).ok) break; } catch { /* starting */ }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
    for (const actor of [dispatcher, leader]) {
      const context = await browser.newContext({ viewport: actor === dispatcher
        ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
      try {
        await context.addCookies([{ name: accessCookie, value: actor.token, domain: '127.0.0.1',
          path: '/api', httpOnly: true, sameSite: 'Lax' }]);
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const button = name => page.getByRole('button', { name, exact: true });
        await page.goto(origin + '/outages');

        const open = async () => {
          await button('View Outage ' + reference).click();
          await page.getByRole('heading', { name: 'Assignment history' }).waitFor();
        };
        await open();
        if (actor === dispatcher) {
          await button('Queue for dispatch').click();
          await page.getByText('Awaiting crew.', { exact: true }).waitFor();
          await open();
          await page.locator('select[name=crew]').selectOption({ label: 'Charlie - Charlie' });
          await button('Assign crew').click();
          await page.getByText('Crew assigned.', { exact: true }).waitFor();
          await open();
          await page.getByLabel('Withdrawal reason').waitFor();
          assert.equal(await button('Accept assignment').count(), 0);
        } else {
          assert.equal(await button('Withdraw assignment').count(), 0);
          await page.getByLabel('Rejection reason').waitFor();
          await button('Accept assignment').click();
          await page.getByText('Assignment accepted.', { exact: true }).waitFor();
          await open();
          await page.getByText(/Pending to Accepted/).waitFor();
        }
      } finally { await context.close(); }
    }
  } finally {
    await browser?.close();
    if (frontend.exitCode === null) {
      const exit = once(frontend, 'exit');
      frontend.kill();
      await exit;
    }
  }
}
