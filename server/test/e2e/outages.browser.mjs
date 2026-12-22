import { outageScopes } from '../../src/config/outage-scopes.js';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { accessCookie } from '../../src/utils/auth-cookie.js';

export async function exerciseBrowser(api, env, agent, dispatcher, area, admin) {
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
    outageScopes.set(agent.user_id, { outages: [], areas: [area] });
    let report;
    for (const actor of [dispatcher, agent, dispatcher, admin]) {
      const context = await browser.newContext({ viewport: actor === dispatcher
        ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
      try {
        await context.addCookies([{ name: accessCookie, value: actor.token, domain: '127.0.0.1',
          path: '/api', httpOnly: true, sameSite: 'Lax' }]);
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const button = name => page.getByRole('button', { name, exact: true });
        await page.goto(origin + '/outages');
        if (actor === admin) {
          await page.getByText(/OUTAGE_SCOPES/).waitFor();
          outageScopes.set(admin.user_id,{outages:[report],areas:[]});
          const requests = [];
          page.on('request',req=>{
            const path = new URL(req.url()).pathname;
            if (path.startsWith('/api/outages') && req.method()!=='OPTIONS') requests.push(req.method()+' '+path);
          });
          await page.reload();
          await page.getByRole('button',{name:/^View Outage /}).click();
          const dialog = page.getByRole('dialog');
          await dialog.getByRole('heading',{name:'Status history'}).waitFor();
          await dialog.locator('.outage-history li').filter({hasText:'Classified'}).waitFor();
          await dialog.locator('.sla li').first().waitFor();
          assert.equal(await dialog.locator('.sla li').count(), 2);
          assert.equal(await button('Register Outage').count(),0);
          assert.equal(await dialog.locator('form,select,input,textarea').count(),0);
          assert.deepEqual([...new Set(requests)].sort(),['GET /api/outages','GET /api/outages/'+report,
            'GET /api/outages/'+report+'/status-history']);
          await page.goto(origin + '/administration');
          await page.getByText('SLA policies', { exact: true }).click();
          const form = page.locator('.sla form');
          await form.locator('[name=priority]').selectOption('high');
          await form.locator('[name=severity]').selectOption('major');
          await form.locator('[name=response_minutes]').fill('15');
          await form.locator('[name=restoration_minutes]').fill('60');
          await form.locator('[name=warning_minutes]').fill('5');
          await button('Publish policy').click();
          await page.getByText('Policy published for future classifications.').waitFor();
          continue;
        }
        if (actor === dispatcher && report) {
          const open = async () => {
            await page.getByRole('button', { name: /^View Outage / }).click();
            await page.getByRole('dialog').getByText(report, { exact: true }).waitFor();
          };
          await open();
          await button('Start review').click();
          await page.getByText('Status updated.', { exact: true }).waitFor();
          await open();
          await page.getByRole('dialog').locator('[name=priority]').selectOption('critical');
          await button('Save assessment').click();
          await page.getByText('Assessment updated.', { exact: true }).waitFor();
          await open();
          await button('Classify outage').click();
          await page.getByText('Outage classified.', { exact: true }).waitFor();
          await page.getByText('Classified', { exact: true }).filter({ visible: true }).first().waitFor();
          continue;
        }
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
        const reference = (await page.getByText(/^Registered outage /).innerText())
          .slice('Registered outage '.length, -1);
        const view = button('View Outage ' + reference);
        await view.waitFor();
        await page.getByRole('searchbox').fill('no-such-reference');
        await page.getByText('No matching outages').waitFor();
        await page.getByRole('searchbox').fill(reference);
        await view.click();
        await dialog.getByText(reference, { exact: true }).waitFor();
        await dialog.locator('.outage-history li').filter({ hasText: 'New' }).waitFor();
        report = await dialog.locator('dd').first().innerText();
        outageScopes.set(dispatcher.user_id, { outages: [report], areas: [] });
        await dialog.locator('[name=resource]').selectOption({ index: 1 });
        await button('Link resource').click();
        await page.getByText('Affected resource associated.', { exact: true }).waitFor();
        await view.click();
        await button('Submit report').click();
        await page.getByText('Status updated.', { exact: true }).waitFor();
      } finally { await context.close(); }
    }
  } finally {
    outageScopes.delete(admin.user_id);
    outageScopes.delete(agent.user_id);
    outageScopes.delete(dispatcher.user_id);
    await browser?.close();
    if (frontend.exitCode === null) {
      const exit = once(frontend, 'exit');
      frontend.kill();
      await exit;
    }
  }
}
