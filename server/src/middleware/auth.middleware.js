import { parseCookie } from 'cookie';
import { currentUser } from '../services/auth.service.js';
import { accessCookie } from '../utils/auth-cookie.js';
import { verifyToken } from '../utils/jwt.js';

function unauthorized(res) {
  return res.status(401).json({ success: false, message: 'Authentication required.', data: null });
}

export default async function authenticate(req, res, next) {
  const token = parseCookie(req.headers.cookie ?? '')[accessCookie];
  if (!token) return unauthorized(res);

  let claims;
  try {
    // verifyToken validates the decimal subject and PostgreSQL bigint upper bound.
    claims = await verifyToken(token);
  } catch (error) {
    if (error.code === 'INVALID_JWT_CONFIG') throw error;
    return unauthorized(res);
  }

  // Keep database errors outside the token rejection path for Express 5.
  const user = await currentUser(claims.sub);
  if (!user) return unauthorized(res);
  req.user = user;
  next();
}
