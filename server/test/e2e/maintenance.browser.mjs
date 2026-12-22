import { workAreas } from '../../src/config/work-order-scopes.js';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { accessCookie } from '../../src/utils/auth-cookie.js';

export async function exerciseBrowser(api, env, planner, tech, admin) {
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
    for (const actor of [admin, planner, tech]) {
      const context = await browser.newContext({ viewport: actor === tech
        ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
      try {
        await context.addCookies([{ name: accessCookie, value: actor.token, domain: '127.0.0.1',
          path: '/api', httpOnly: true, sameSite: 'Lax' }]);
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const button = name => page.getByRole('button', { name, exact: true });
        await page.goto(origin + '/maintenance-plans');
        const dialog = page.getByRole('dialog');
        const field = name => dialog.locator('[name=' + name + ']');
        if (actor === admin) {
          const create = button('New plan');
          await page.getByRole('table').waitFor();
          // Simulate a scope change between loading the directory and opening the form.
          workAreas.delete(admin.user_id);
          await create.click();
          await dialog.getByText(/WORK_ORDER_SCOPES/).waitFor();
          await button('Close dialog').click();
          await page.reload();
          await page.getByText(/WORK_ORDER_SCOPES/).waitFor();
          assert.ok(await create.isDisabled());
          workAreas.set(admin.user_id,['99999']);
          await button('Retry').click();
          await create.click();
          await dialog.getByText(/No eligible assets/).waitFor();
          await button('Close dialog').click();
          workAreas.set(admin.user_id,workAreas.get(planner.user_id));
          await create.click();
          await field('asset_id').selectOption({index:1});
          await field('permit_required').selectOption('no');
          await field('title').fill('Administrator check');
          await field('instructions').fill('Inspect connections');
          await field('next_due').fill('2031-04-30');
          await button('Create active plan').click();
          await button('View Administrator check').click();
          assert.equal(await button('Generate work order').count(),0);
          await button('Edit plan').click();
          await field('title').fill('Updated administrator check');
          await button('Save changes').click();
          await button('View Updated administrator check').click();
          await dialog.getByRole('heading',{name:'Updated administrator check'}).waitFor();
          continue;
        }
        if (actor === planner) {
          await button('New plan').click();
          await field('asset_id').selectOption({ index:2 });
          await field('permit_required').selectOption('no');
          await field('title').fill('Browser plan');
          await field('instructions').fill('Check connections');
          await field('next_due').fill('2025-04-30');
          await button('Create active plan').click();
          await button('View Browser plan').click();
          await button('Generate work order').click();
          await field('crew_id').selectOption({ label:'North B' });
          const local = hours => {
            const d = new Date(Date.now() + hours * 3600000);
            return new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,16);
          };
          await field('scheduled_start').fill(local(3));
          await field('scheduled_end').fill(local(4));
          await button('Schedule work').click();
          await page.getByText('Work order generated.',{ exact:true }).waitFor();
        }
        await button('View Browser plan').click();
        await dialog.getByText(/Order #.*Scheduled/).waitFor();
        assert.equal(await button('Edit plan').count(),actor === planner ? 1 : 0);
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
