import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { accessCookie } from '../../src/utils/auth-cookie.js';

export async function exerciseBrowser(api, env, planner, tech, supervisor, admin) {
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
    for (const [step, actor] of [planner, tech, supervisor, planner, supervisor, tech, admin].entries()) {
      const context = await browser.newContext({ viewport: actor === tech
        ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
      try {
        await context.addCookies([{ name: accessCookie, value: actor.token, domain: '127.0.0.1',
          path: '/api', httpOnly: true, sameSite: 'Lax' }]);
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const button = name => page.getByRole('button', { name, exact: true });
        if (actor === admin) {
          await page.goto(origin + '/administration');
          await page.locator('summary').filter({ hasText: /^Inventory$/ }).click();
          const panel = page.locator('.stock-panel');
          await panel.getByLabel('Material code').fill('PART-A');
          await panel.getByLabel('Material name').fill('Browser test part');
          await panel.getByLabel('Unit').fill('piece');
          await button('Register material').click();
          await panel.getByText('Material registered.').waitFor();
          await panel.locator('select[name=item_id]').selectOption({ index: 1 });
          await panel.getByLabel('Quantity').fill('10');
          await button('Replenish stock').click();
          await panel.getByText('Stock movement recorded.').waitFor();
          await panel.getByText(/Balance 10/).waitFor();
          continue;
        }
        await page.goto(origin + '/dashboard');
        await page.locator('a.order-count').click();
        const dialog = page.getByRole('dialog');
        const field = name => dialog.locator('[name=' + name + ']');
        const open = async () => {
          await button('View Browser inspection').click();
          await dialog.getByRole('heading', { name: 'Work history' }).waitFor();
        };
        if (step >= 3) {
          await button('View Browser permit').click();
          await dialog.getByRole('heading', { name: 'Work history' }).waitFor();
          if (actor === planner) {
            await dialog.getByLabel('Fixture A').check();
            await dialog.getByLabel('Fixture B').check();
            await button('Request permit').click();
          } else if (actor === supervisor) {
            await button('Approve permit').click();
          } else {
            await button('Activate permit and start work').click();
          }
          await page.getByText(actor === tech ? 'Work started.' : 'Permit updated.', { exact: true }).waitFor();
        } else if (actor === planner) {
          await button('New work order').click();
          await field('title').fill('Browser inspection');
          await field('asset_id').selectOption({ index: 1 });
          await field('instructions').fill('Check meter');
          await field('permit_required').selectOption('no');
          await field('crew_id').selectOption({ label: 'North A' });
          const local = minutes => {
            const d = new Date(Date.now() + minutes * 60000);
            return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
          };
          await field('scheduled_start').fill(local(-5));
          await field('scheduled_end').fill(local(20));
          await button('Schedule work').click();
          await page.getByText('Work order scheduled.', { exact: true }).waitFor();
          await open();
          await field('priority').selectOption('critical');
          await button('Save schedule').click();
          await page.getByText('Schedule updated.', { exact: true }).waitFor();
        } else if (actor === tech) {
          await open();
          assert.equal(await button('Save schedule').count(), 0);
          await button('Start work').click();
          await page.getByText('Work started.', { exact: true }).waitFor();
          await open();
          await dialog.getByText('Materials used', { exact: true }).click();
          const stock = dialog.locator('.stock-panel');
          await stock.locator('select[name=item_id]').selectOption({ index: 1 });
          await stock.getByLabel('Quantity').fill('1');
          await button('Record consumption').click();
          await stock.getByText('Stock movement recorded.').waitFor();
          await stock.getByText(/WIRE -1 roll/).waitFor();
          await field('progress').fill('60');
          await page.getByLabel('Progress note').fill('Reading confirmed');
          await button('Record progress').click();
          await page.getByText('Progress recorded.', { exact: true }).waitFor();
          await open();
          await page.getByLabel('Completion notes').fill('Meter checked');
          await button('Complete work').click();
          await page.getByText('Work order completed.', { exact: true }).waitFor();
          await page.getByRole('link',{ name:/Notifications, [1-9]/ }).click();
          await button('unread').click();
          await button('Open record').first().click();
          await dialog.getByText('Meter checked',{exact:true}).waitFor();
          await page.goto(origin + '/notifications');
          await button('Mark all as read').click();
          await page.getByRole('link',{name:'Notifications, 0 unread'}).waitFor();
          await button('read').click();
          await page.getByText('Work order assigned').first().waitFor();
        } else {
          await page.getByRole('searchbox').fill('Browser inspection');
          await open();
          await dialog.getByText('Meter checked', { exact: true }).waitFor();
          await dialog.getByText('Reading confirmed', { exact: true }).waitFor();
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
