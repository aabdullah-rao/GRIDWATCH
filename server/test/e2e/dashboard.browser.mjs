import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { accessCookie } from '../../src/utils/auth-cookie.js';

export async function exerciseBrowser(api, env, agent, planner) {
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
    for (const actor of [agent, planner]) {
      const context = await browser.newContext({ viewport: actor === agent
        ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
      try {
        await context.addCookies([{ name: accessCookie, value: actor.token, domain: '127.0.0.1',
          path: '/api', httpOnly: true, sameSite: 'Lax' }]);
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const button = name => page.getByRole('button', { name, exact: true });
        await page.goto(origin + '/dashboard');
        await page.getByRole('region',{name:'Operational summary'}).waitFor();
        if (actor === agent) {
          assert.equal(await page.locator('a.order-count').count(),0);
          await page.getByLabel('From',{exact:true}).fill('2025-01-02');
          await page.getByLabel('To',{exact:true}).fill('2025-01-02');
          await button('Apply dates').click();
          await page.getByText(/4 reports.*last 1 day/).waitFor();
          await page.getByText(/Average restoration time 90 min/).waitFor();
          await page.route('**/dashboard/summary*',route => route.fulfill({status:500}),{times:1});
          await button('Refresh').click();
          await page.getByText(/Unable to load dashboard/).waitFor();
          assert.equal(await page.getByText('Active outages').count(),0);
          await button('All dates').click();
          await page.getByText('Active outages',{exact:true}).waitFor();
        } else {
          assert.equal(await page.getByText('Active outages').count(),0);
          await page.locator('a.order-count').click();
          await page.waitForURL('**/work-orders');
        }
        await page.goto(origin + '/reports');
        const report = page.getByRole('combobox',{name:'Report',exact:true});
        await report.waitFor();
        if (actor===agent) {
          assert.equal(await report.locator('option').count(),1);
          await page.getByRole('combobox',{name:'Status',exact:true}).selectOption('Restored');
          await button('Apply filters').click();
          await page.getByText(/Applied filters.*Restored/).waitFor();
          assert.equal(await page.locator('tbody tr').count(),1);
          const [file] = await Promise.all([page.waitForEvent('download'),button('Export CSV').click()]);
          assert.equal(file.suggestedFilename(),'outages.csv');
          assert.equal(await file.failure(),null);
        } else {
          await report.selectOption('maintenance');
          await button('Next').click();
          await page.getByText('Page 2 of 2').waitFor();
          await report.selectOption('inspections');
          await page.getByRole('table',{name:'Inspection findings'}).waitFor();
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
