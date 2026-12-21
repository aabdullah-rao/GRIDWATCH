import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { accessCookie } from '../../src/utils/auth-cookie.js';

export async function exerciseBrowser(api, env, planner, reader) {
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
    for (const actor of [planner, reader]) {
      const context = await browser.newContext({ viewport: actor === reader
        ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
      try {
        await context.addCookies([{ name: accessCookie, value: actor.token, domain: '127.0.0.1',
          path: '/api', httpOnly: true, sameSite: 'Lax' }]);
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const button = name => page.getByRole('button', { name, exact: true });
        await page.goto(origin + '/assets');
        await button('View D-ISB-01').waitFor();
        if (actor === reader) {
          assert.equal(await button('Register Asset').count(), 0);
          await button('View D-ISB-01').click();
          await page.getByText('Pine Transformer', { exact: true }).last().waitFor();
          assert.equal(await button('Edit asset').count(), 0);
          assert.equal(await button('Archive asset').count(), 0);
          continue;
        }
        await button('Register Asset').click();
        const dialog = page.getByRole('dialog');
        const field = name => dialog.locator('[name="' + name + '"]');
        await field('asset_tag').fill('WEB-TEST');
        await field('asset_name').fill('Browser pole');
        for (const name of ['asset_type_id', 'service_area_id', 'zone_id', 'feeder_id']) {
          await field(name).selectOption({ index: 1 });
        }
        await field('location_description').fill('Test site');
        await button('Continue').click();
        await field('condition_score').fill('101');
        await dialog.getByRole('button', { name: 'Register Asset' }).click();
        await dialog.getByRole('alert').waitFor();
        await field('condition_score').fill('0');
        await dialog.getByRole('button', { name: 'Register Asset' }).click();
        await button('View WEB-TEST').click();
        await button('Edit asset').click();
        await field('asset_name').fill('Updated pole');
        await field('asset_status').selectOption('inactive');
        await button('Continue').click();
        await button('Save changes').click();
        await page.getByText('Updated pole', { exact: true }).waitFor();
        await page.getByRole('searchbox').fill('WEB-TEST');
        await page.locator('.asset-filters [name=status]').selectOption('inactive');
        await button('View WEB-TEST').click();
        await button('Archive asset').click();
        await button('Confirm archive').click();
        await page.getByText('Asset archived.', { exact: true }).waitFor();
        await page.locator('.asset-filters [name=status]').selectOption('archived');
        await button('View WEB-TEST').click();
        await dialog.getByText('Updated pole', { exact: true }).waitFor();
        assert.equal(await button('Edit asset').count(), 0);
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
