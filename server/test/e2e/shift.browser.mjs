import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { accessCookie } from '../../src/utils/auth-cookie.js';

export async function exerciseBrowser(api, env, sender, receiver, change, admin, outsider) {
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
    for (const actor of [admin,sender,receiver]) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      try {
        await context.addCookies([{ name:accessCookie, value:actor.token, domain:'127.0.0.1',
          path:'/api', httpOnly:true, sameSite:'Lax' }]);
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        await page.goto(origin + '/shift-handover');
        const click = name => page.getByRole('button',{name}).click();
        if (actor === admin) {
          const local = hours => {
            const date = new Date(Date.now() + hours * 3600000);
            return new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
          };
          await page.getByLabel('Employee').selectOption(outsider.user_id);
          await page.getByLabel('Start (local)').fill(local(24));
          await page.getByLabel('End (local)').fill(local(25));
          await click('Schedule shift');
          await page.getByText('Shift scheduled.').waitFor();
          assert.equal(await page.getByText('Operational notes').count(),0);
        } else if (actor === sender) {
          await click(/^Prepare for/);
          await page.getByText(/Permit required: Missing/).waitFor();
          await page.getByRole('checkbox').check();
          await page.getByLabel('Operational notes').fill('Review outstanding work');
          await click('Save draft');
          await click('Submit handover');
          await page.getByText('Handover submitted.').waitFor();
          await change();
        } else {
          await page.goto(origin + '/notifications');
          await click('Open record');
          await page.getByText('Review outstanding work').waitFor();
          await click('Acknowledge receipt');
          await page.getByText('Receipt acknowledged.').waitFor();
          await page.getByText(/Handover #.*Acknowledged/).waitFor();
          assert.equal(await page.getByRole('button',{name:'Acknowledge receipt'}).count(),0);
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
