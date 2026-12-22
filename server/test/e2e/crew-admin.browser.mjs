import { signToken } from '../../src/utils/jwt.js';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { accessCookie } from '../../src/utils/auth-cookie.js';

export async function exerciseBrowser(api, env, admin, dispatcher) {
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
    for (const actor of [dispatcher, admin]) {
      const context = await browser.newContext({ viewport: actor === dispatcher
        ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
      try {
        await context.addCookies([{ name: accessCookie, value: await signToken(actor.user_id), domain: '127.0.0.1',
          path: '/api', httpOnly: true, sameSite: 'Lax' }]);
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const button = name => page.getByRole('button', { name, exact: true });
        await page.goto(origin+'/field-crews');
        await button('View CREW-01').waitFor();
        const me = await context.request.get(api+'/auth/me');
        assert.equal((await me.json()).data.user.role.role_name,actor===dispatcher?'Dispatcher':'Administrator');
        if (actor===dispatcher) {
          assert.equal(await button('New crew').count(),0);
          assert.equal(await button('Manage CREW-01').count(),0);
          continue;
        }
        const dialog = page.getByRole('dialog');
        const field = name=>dialog.locator('[name='+name+']');
        const manage = async name=>{
          await button('Manage UI-01').click();
          await dialog.getByRole('button',{name,exact:true}).click();
        };
        await button('New crew').click();
        await field('crew_code').fill('UI-01');
        await field('crew_name').fill('Browser crew');
        await field('home_service_area_id').selectOption({label:'Northern Area'});
        await button('Create crew').click();
        await manage('Edit');
        await field('crew_name').fill('Browser response');
        await button('Save crew').click();
        await page.getByText('Crew updated.').waitFor();
        await manage('Members');
        const option = field('technician_id').locator('option').filter({hasText:'Charlie'});
        await field('technician_id').selectOption(await option.getAttribute('value'));
        await button('Add member').click();
        await page.getByText('Membership added.').waitFor();
        await manage('Leadership');
        await field('membership_id').selectOption({index:1});
        await button('Appoint leader').click();
        await page.getByText('Crew leader appointed.').waitFor();
        await button('View UI-01').click();
        await dialog.getByRole('table').getByText('Charlie').waitFor();
        await button('Close').click();
        await manage('Deactivate');
        await dialog.getByRole('checkbox').check();
        await button('Deactivate crew').click();
        await page.getByText('Crew deactivated.').waitFor();
        await button('Manage UI-01').waitFor({state:'detached'});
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
