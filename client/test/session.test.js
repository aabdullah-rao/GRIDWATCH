import assert from 'node:assert/strict';
import test from 'node:test';
import { createSession, destination, hasPermission } from '../src/auth/session.js';

const user = {
  user_id: '9007199254740993', full_name: 'Test Agent', email: 'agent@example.test',
  role: { role_id: '2', role_name: 'Consumer-Service Agent' },
  permissions: ['outages.read', 'assets.read'],
};
const success = value => ({ data: { success: true, data: { user: value } } });
const denied = status => Object.assign(new Error('Internal failure detail'), { response: { status } });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

function fixture() {
  const calls = [];
  let request, failure;
  const client = {
    get: async (url, config) => { calls.push([url, config]); throw denied(401); },
    post: async (url, body, config) => {
      calls.push([url, body, config]);
      return url.endsWith('login') ? success(user) : { data: { success: true } };
    },
    interceptors: {
      request: { use: handler => { request = handler; } },
      response: { use: (_, handler) => { failure = handler; } },
    },
  };
  const session = createSession(client);
  async function unauthorized(config, status = 401) {
    await assert.rejects(failure({ ...denied(status), config }));
  }
  return { session, client, calls, request: config => request(config), unauthorized };
}

test('restore deduplicates startup and preserves the exact BIGINT profile', async () => {
  const { session, client } = fixture();
  const pending = deferred();
  let requests = 0;
  client.get = async () => { requests++; return pending.promise; };
  const a = session.restore();
  const b = session.restore();
  assert.equal(a, b);
  assert.equal(session.getSnapshot().status, 'loading');
  pending.resolve(success({ ...user, password_hash: 'not a profile field' }));
  await a;
  assert.equal(requests, 1);
  assert.deepEqual(session.getSnapshot(), { status: 'authenticated', user, busy: null, error: null });
});

test('missing session, login, protected permissions and logout', async () => {
  const { session, calls } = fixture();
  await session.restore();
  assert.equal(session.getSnapshot().status, 'anonymous');
  assert.equal(await session.login('agent@example.test', '  valid password  '), true);
  assert.deepEqual(calls[1], ['/auth/login', { email: 'agent@example.test', password: '  valid password  ' },
    { gridwatchAuthRequest: true }]);
  assert.ok(hasPermission(session.getSnapshot().user, 'assets.read'));
  assert.equal(hasPermission(session.getSnapshot().user, 'users.create'), false);
  assert.equal(await session.logout(), true);
  assert.deepEqual(calls[2], ['/auth/logout', {}, { gridwatchAuthRequest: true }]);
  assert.equal(session.getSnapshot().status, 'anonymous');
  assert.equal(session.getSnapshot().user, null);
});

test('selected role is sent for server-side login verification', async () => {
  const { session, calls } = fixture();
  await session.restore();
  assert.equal(await session.login('agent@example.test', 'password', 'Dispatcher'), true);
  assert.deepEqual(calls[1][1], {
    email: 'agent@example.test', password: 'password', role_name: 'Dispatcher',
  });
});

test('startup outage fails closed and a retry can restore', async () => {
  const { session, client } = fixture();
  client.get = async () => { throw denied(500); };
  await session.restore();
  assert.equal(session.getSnapshot().status, 'error');
  assert.equal(session.getSnapshot().user, null);
  assert.doesNotMatch(session.getSnapshot().error, /Internal/);
  client.get = async () => success(user);
  await session.restore();
  assert.equal(session.getSnapshot().status, 'authenticated');
});

test('malformed success and numeric identity fail closed', async () => {
  const { session, client } = fixture();
  for (const value of [{ ...user, user_id: 42 }, { ...user, permissions: null }, { ...user, user_id: '9223372036854775808' }]) {
    client.get = async () => success(value);
    await session.restore();
    assert.equal(session.getSnapshot().status, 'error');
    assert.equal(session.getSnapshot().user, null);
  }
});

test('failed login returns actionable sanitized errors', async () => {
  const { session, client } = fixture();
  await session.restore();
  for (const [status, message] of [[401, 'Invalid email or password.'], [429, 'Too many sign-in attempts. Please try again later.'], [500, 'Unable to sign in. Please try again.']]) {
    client.post = async () => { throw denied(status); };
    assert.equal(await session.login('agent@example.test', 'password'), false);
    assert.equal(session.getSnapshot().status, 'anonymous');
    assert.equal(session.getSnapshot().error, message);
    assert.equal(session.getSnapshot().busy, null);
  }
});

test('concurrent submit is ignored while actual login is pending', async () => {
  const { session, client } = fixture();
  await session.restore();
  const pending = deferred();
  let requests = 0;
  client.post = async () => { requests++; return pending.promise; };
  const first = session.login('agent@example.test', 'password');
  assert.equal(session.getSnapshot().busy, 'login');
  assert.equal(await session.login('other@example.test', 'wrong'), false);
  assert.equal(requests, 1);
  pending.resolve(success(user));
  assert.equal(await first, true);
});

test('failed logout does not falsely claim that the session was cleared', async () => {
  const { session, client } = fixture();
  await session.restore();
  await session.login(user.email, 'password');
  client.post = async () => { throw denied(500); };
  assert.equal(await session.logout(), false);
  assert.equal(session.getSnapshot().status, 'authenticated');
  assert.equal(session.getSnapshot().error, 'Sign-out failed. Please try again.');
});

test('protected 401 invalidates session, but 403 and auth request failures do not', async () => {
  const { session, request, unauthorized } = fixture();
  await session.restore();
  await session.login(user.email, 'password');
  const config = request({ url: '/service-areas' });
  await unauthorized(config, 403);
  assert.equal(session.getSnapshot().status, 'authenticated');
  await unauthorized(request({ url: '/auth/me', gridwatchAuthRequest: true }));
  assert.equal(session.getSnapshot().status, 'authenticated');
  await unauthorized(config);
  assert.equal(session.getSnapshot().status, 'anonymous');
  assert.match(session.getSnapshot().error, /expired/);
});

test('a delayed 401 cannot sign out a new session', async () => {
  const { session, request, unauthorized } = fixture();
  await session.restore();
  await session.login(user.email, 'password');
  const old = request({ url: '/service-areas' });
  await session.logout();
  await session.login(user.email, 'password');
  await unauthorized(old);
  assert.equal(session.getSnapshot().status, 'authenticated');
});

test('return path must be an allowed internal route', () => {
  assert.equal(destination('/outages', user), '/outages');
  for (const value of ['/service-areas', '//evil.test', 'https://evil.test', '', null, '__proto__', '/unknown']) {
    assert.equal(destination(value, user), '/dashboard');
  }
  assert.equal(hasPermission(null, 'users.read'), false);
  assert.equal(hasPermission({ ...user, role: { role_name: 'Administrator' } }, 'users.read'), false);
});

test('background revalidation updates permissions without clearing the current page', async () => {
  const { session, client } = fixture();
  await session.restore();
  await session.login(user.email, 'password');
  const pending = deferred();
  client.get = () => pending.promise;
  const refreshing = session.revalidate();
  assert.equal(session.getSnapshot().status, 'authenticated');
  pending.resolve(success({ ...user, permissions: ['assets.read'] }));
  await refreshing;
  assert.equal(hasPermission(session.getSnapshot().user, 'outages.read'), false);
});

test('background revalidation discards a session rejected by the server', async () => {
  const { session } = fixture();
  await session.restore();
  await session.login(user.email, 'password');
  await session.revalidate();
  assert.equal(session.getSnapshot().status, 'anonymous');
  assert.match(session.getSnapshot().error, /expired/);
});

test('administration requires an explicit users.read grant for return navigation', () => {
  assert.equal(destination('/administration', user), '/dashboard');
  const granted = { ...user, permissions: ['users.read'] };
  assert.equal(destination('/administration', granted), '/dashboard');
  assert.equal(destination('/administration', { ...granted, role: { role_name: 'Administrator' } }), '/administration');
});

test('field crew navigation requires the crews.read grant', () => {
  assert.equal(destination('/field-crews', user), '/dashboard');
  const granted = { ...user, permissions: [...user.permissions, 'crews.read'] };
  assert.equal(destination('/field-crews', granted), '/field-crews');
});
