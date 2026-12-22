// Session state stays in memory. The HTTP-only cookie is owned by the server.
const authRequest = { gridwatchAuthRequest: true };
const empty = { status: 'loading', user: null, busy: null, error: null };
const maxId = '9223372036854775807';

function isId(value) {
  return typeof value === 'string' && value.length <= maxId.length &&
    /^[1-9]/.test(value) && !/[^0-9]/.test(value) &&
    (value.length < maxId.length || value <= maxId);
}

function profile(response) {
  const user = response.data?.data?.user;
  if (response.data?.success !== true || !isId(user?.user_id) ||
      typeof user.full_name !== 'string' || typeof user.email !== 'string' ||
      !isId(user.role?.role_id) || typeof user.role.role_name !== 'string' ||
      !Array.isArray(user.permissions) || user.permissions.some(key => typeof key !== 'string')) {
    throw new Error('Invalid authentication response.');
  }
  return {
    user_id: user.user_id,
    full_name: user.full_name,
    email: user.email,
    role: { role_id: user.role.role_id, role_name: user.role.role_name },
    permissions: [...user.permissions],
  };
}

function loginError(error) {
  switch (error.response?.status) {
    case 400: return 'Enter a valid email address and password.';
    case 401: return 'Invalid email or password.';
    case 403: return 'Sign-in request was rejected. Check the application configuration.';
    case 429: return 'Too many sign-in attempts. Please try again later.';
    default: return 'Unable to sign in. Please try again.';
  }
}

export const routePermissions = Object.freeze({
  '/shift-handover': 'shifts.read',
  '/administration': 'users.read',
  '/assets': 'assets.read',
  '/field-crews': 'crews.read',
  '/maintenance-plans': 'maintenance_plans.read',
  '/inspections': 'inspections.read',
  '/work-orders': 'work_orders.read',
  '/outages': 'outages.read',
  '/service-areas': 'service_areas.read',
});

export function hasPermission(user, permission) {
  if (permission === 'users.read' && user?.role?.role_name !== 'Administrator') return false;
  return !!user && user.permissions.includes(permission);
}

// Only allow return navigation to an existing internal page.
export function destination(from, user) {
  if (typeof from !== 'string' || !Object.hasOwn(routePermissions, from)) return '/dashboard';
  return hasPermission(user, routePermissions[from]) ? from : '/dashboard';
}

export function createSession(client) {
  let state = { ...empty };
  let generation = 0;
  let restoring = null;
  const listeners = new Set();

  function set(next) {
    state = next;
    for (const listener of listeners) listener();
  }

  function anonymous(error = null) {
    set({ status: 'anonymous', user: null, busy: null, error });
  }

  function authenticated(user) {
    set({ status: 'authenticated', user, busy: null, error: null });
  }

  function invalidate(started) {
    if (started !== generation || state.status !== 'authenticated' || state.busy) return;
    ++generation;
    anonymous('Your session has expired. Please sign in again.');
  }

  // Ignore 401 responses from requests started under a previous session, and
  // let the dedicated auth operations interpret their own responses.
  client.interceptors.request.use(config => {
    config.gridwatchSessionGeneration = generation;
    return config;
  }, undefined, { synchronous: true });
  client.interceptors.response.use(response => response, error => {
    if (error.response?.status === 401 && !error.config?.gridwatchAuthRequest) {
      invalidate(error.config?.gridwatchSessionGeneration);
    }
    return Promise.reject(error);
  });

  function restore(background = false) {
    if (restoring) return restoring;
    if (state.busy || (background && state.status !== 'authenticated')) return Promise.resolve();
    const started = background ? generation : ++generation;
    const previousUser = state.user;
    const wasAuthenticated = state.status === 'authenticated';
    if (!background) set({ ...empty });
    restoring = (async () => {
      try {
        const response = await Promise.resolve().then(() => client.get('/auth/me', authRequest));
        const user = profile(response);
        if (started === generation) {
          if (previousUser && previousUser.user_id !== user.user_id) ++generation;
          authenticated(user);
        }
      } catch (error) {
        if (started !== generation) return;
        if (error.response?.status === 401) {
          ++generation;
          anonymous(wasAuthenticated ? 'Your session has expired. Please sign in again.' : null);
        } else if (!background) {
          set({ ...empty, status: 'error', error: 'Unable to verify your session. Please try again.' });
        }
      } finally {
        restoring = null;
      }
    })();
    return restoring;
  }

  async function login(email, password, roleName) {
    if (state.status !== 'anonymous' || state.busy) return false;
    const started = ++generation;
    set({ ...state, busy: 'login', error: null });
    try {
      const credentials = { email, password };
      if (roleName !== undefined) credentials.role_name = roleName;
      const user = profile(await client.post('/auth/login', credentials, authRequest));
      if (started !== generation) return false;
      authenticated(user);
      return true;
    } catch (error) {
      if (started === generation) anonymous(loginError(error));
      return false;
    }
  }

  async function logout() {
    if (state.status !== 'authenticated' || state.busy) return false;
    const started = ++generation;
    set({ ...state, busy: 'logout', error: null });
    try {
      const response = await client.post('/auth/logout', {}, authRequest);
      if (response.data?.success !== true) throw new Error('Invalid logout response.');
      if (started !== generation) return false;
      anonymous();
      return true;
    } catch {
      if (started === generation) set({ ...state, busy: null, error: 'Sign-out failed. Please try again.' });
      return false;
    }
  }

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    restore: () => restore(),
    revalidate: () => restore(true),
    login,
    logout,
    clearError() {
      if (state.error) set({ ...state, error: null });
    },
  };
}
