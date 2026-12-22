import {randomBytes, randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { accessCookie } from '../../src/utils/auth-cookie.js';

export async function exerciseBrowser(api, env, admin) {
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
    const email=randomUUID()+'@example.test';
    const password=randomBytes(24).toString('hex');
    const user=await browser.newPage({viewport:{width:390,height:844}});
    const review=await browser.newPage();
    await review.context().addCookies([{name:accessCookie,value:admin.token,domain:'127.0.0.1',
      path:'/api',httpOnly:true,sameSite:'Lax'}]);
    user.setDefaultTimeout(10000);
    review.setDefaultTimeout(10000);
    const click=name=>user.getByRole('button',{name,exact:true}).click();
    await user.goto(origin+'/login');
    await click('Request an account');
    await user.locator('#request-name').fill('Browser employee');
    await user.locator('#request-email').fill(email);
    await user.locator('#request-role').selectOption('Dispatcher');
    assert.ok(!(await user.locator('#request-role option').allTextContents()).includes('Administrator'));
    await click('Submit request');
    await user.getByText(/If eligible/).waitFor();
    await review.goto(origin+'/administration');
    await review.getByText('Account Requests',{exact:true}).click();
    const row=review.locator('article').filter({hasText:'Browser employee'});
    await row.locator('select').selectOption('Field Technician');
    await row.getByRole('button',{name:'Approve',exact:true}).click();
    const token=await review.getByLabel('One-time code').inputValue();
    await review.getByText('Dismiss code').click();
    assert.equal(await review.getByLabel('One-time code').count(),0);
    await click('Sign Up with invitation');
    await user.locator('#request-email').fill(email);
    await user.locator('#request-role').selectOption('Field Technician');
    await user.locator('#invitation').fill(token);
    await user.locator('#new-password').fill(password);
    await click('Complete registration');
    await user.getByText(/Account created/).waitFor();
    await click('Sign In');
    await user.locator('#email').fill(email);
    await user.locator('#password').fill(password);
    await user.locator('#role_name').selectOption('Field Technician');
    await click('Sign In');
    await user.waitForURL('**/dashboard');
    await user.locator('.dashboard__cards').waitFor();
    await review.getByText('Audit Logs', { exact: true }).click();
    const history = review.getByRole('table', { name: 'Audit history' });
    await history.waitFor();
    await review.locator('.audit-filters select[name=action]').selectOption('registration.approve');
    await review.getByText('Search logs', { exact: true }).click();
    await history.locator('tbody tr').first().getByText('registration.approve', { exact: true }).waitFor();
    assert.ok(!(await history.innerText()).includes(token));
    await review.locator('.audit-filters input[name=actor]').fill('Missing employee');
    await review.getByText('Search logs', { exact: true }).click();
    await review.getByText('No matching audit events.').waitFor();
  } finally {
    await browser?.close();
    if (frontend.exitCode === null) {
      const exit = once(frontend, 'exit');
      frontend.kill();
      await exit;
    }
  }
}
