import env from '../config/env.js';

export const accessCookie = 'gridwatch_access';

export function cookieOptions() {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api',
  };
}
