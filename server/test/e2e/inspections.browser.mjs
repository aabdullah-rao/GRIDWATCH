import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { accessCookie } from '../../src/utils/auth-cookie.js';

export async function exerciseBrowser(api, env, planner, tech, supervisor) {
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
    let created = false;
    for (const actor of [planner, tech, planner, supervisor]) {
      const context = await browser.newContext({ viewport: actor === tech
        ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
      try {
        await context.addCookies([{ name: accessCookie, value: actor.token, domain: '127.0.0.1',
          path: '/api', httpOnly: true, sameSite: 'Lax' }]);
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const button = name => page.getByRole('button', { name, exact: true });
        await page.goto(origin + '/inspections');
        const dialog = page.getByRole('dialog');
        const field = name => dialog.locator('[name=' + name + ']');
        const local = minutes => {
          const d = new Date(Date.now() + minutes * 60000);
          return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        };
        const open = async () => {
          await page.getByRole('searchbox').fill('Browser Inspector');
          await page.getByRole('row').filter({ hasText: 'Browser Inspector' })
            .getByRole('button', { name: /^View inspection/ }).click();
          await dialog.getByRole('heading', { name: 'Inspection history' }).waitFor();
        };
        if (!created) {
          await button('New inspection').click();
          await field('asset').selectOption({ index: 2 });
          await field('staff').selectOption({ label: 'Browser Inspector - North A' });
          await field('scheduled_start').fill(local(-5));
          await field('scheduled_end').fill(local(30));
          await field('permit').selectOption('no');
          await field('checklist').fill('Check cable');
          await button('Schedule inspection').click();
          await page.getByText('Inspection scheduled.', { exact: true }).waitFor();
          created = true;
          continue;
        }
        await open();
        if (actor === tech) {
          await button('Start inspection').click();
          await page.getByText('Inspection started.', { exact: true }).waitFor();
          await open();
          await dialog.getByLabel('Result').selectOption('Fail');
          await dialog.getByLabel('Finding').fill('Cable damage');
          await field('score').fill('35.5');
          await field('label').fill('Poor');
          await button('Complete inspection').click();
          await page.getByText('Inspection completed.', { exact: true }).waitFor();
        } else if (actor === planner) {
          await button('Create corrective order').click();
          assert.equal(await field('instructions').inputValue(), 'Cable damage');
          await field('crew_id').selectOption({ label: 'North A' });
          await field('permit_required').selectOption('no');
          await field('scheduled_start').fill(local(30));
          await field('scheduled_end').fill(local(60));
          await button('Schedule work').click();
          await page.getByText(/Corrective work order scheduled/).waitFor();
        } else {
          await dialog.getByText(/Corrective order #/).waitFor();
          await dialog.getByText(/Poor .*35.50/).waitFor();
          assert.equal(await dialog.getByRole('button').count(), 1);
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
