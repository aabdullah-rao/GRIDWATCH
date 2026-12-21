import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { accessCookie } from '../../src/utils/auth-cookie.js';

export async function exerciseBrowser(api, env, agent, dispatcher) {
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
    for (const actor of [agent, dispatcher]) {
      const context = await browser.newContext({ viewport: actor === dispatcher
        ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
      try {
        await context.addCookies([{ name: accessCookie, value: actor.token, domain: '127.0.0.1',
          path: '/api', httpOnly: true, sameSite: 'Lax' }]);
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const button = name => page.getByRole('button', { name, exact: true });
        await page.goto(origin + '/outages');
        if (actor === dispatcher) {
          await page.getByText(/This directory is limited/).waitFor();
          assert.equal(await button('Register Outage').count(), 0);
          continue;
        }
        await button('Register Outage').click();
        const dialog = page.getByRole('dialog');
        const submit = dialog.getByRole('button', { name: 'Register Outage' });
        await submit.click();
        await dialog.getByText('Enter an outage description.').waitFor();
        await dialog.locator('[name=outage_type]').selectOption('unplanned');
        await dialog.locator('[name=priority]').selectOption('high');
        await dialog.locator('[name=severity]').selectOption('major');
        await dialog.locator('textarea').fill('Browser test');
        await submit.click();
        await page.getByText(/^Registered outage /).waitFor();
        const view = page.getByRole('button', { name: /^View Outage / });
        await view.waitFor();
        const reference = (await view.getAttribute('aria-label')).slice('View Outage '.length);
        await page.getByRole('searchbox').fill('no-such-reference');
        await page.getByText('No matching outages').waitFor();
        await page.getByRole('searchbox').fill(reference);
        await view.click();
        await dialog.getByText(reference, { exact: true }).waitFor();
        await dialog.locator('.outage-history li').filter({ hasText: 'New' }).waitFor();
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
