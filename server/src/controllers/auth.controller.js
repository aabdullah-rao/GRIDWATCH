import { accessCookie, cookieOptions } from '../utils/auth-cookie.js';
import { validCredentials, verifyCredentials, withPermissions, recordLogin } from '../services/auth.service.js';
import { signToken, lifetimeSeconds } from '../utils/jwt.js';

export async function login(req, res) {
  const { email, password, role_name: selectedRole } = req.body ?? {};
  if (!validCredentials(email, password)) {
    return res.status(400).json({ success: false, message: 'Invalid email or password format.', data: null });
  }
  const user = await verifyCredentials(email, password);
  if (!user || (selectedRole !== undefined && selectedRole !== user.role.role_name)) {
    return res.status(401).json({ success: false, message: 'Invalid email or password.', data: null });
  }

  const profile = await withPermissions(user);
  const token = await signToken(user.user_id);
  await recordLogin(user.user_id);
  res.cookie(accessCookie, token, { ...cookieOptions(), maxAge: lifetimeSeconds * 1000 });
  res.json({ success: true, message: 'Login successful.', data: { user: profile } });
}

export function me(req, res) {
  res.json({ success: true, message: 'Current user retrieved.', data: { user: req.user } });
}

export function logout(req, res) {
  res.clearCookie(accessCookie, cookieOptions());
  res.json({ success: true, message: 'Logout successful.', data: null });
}
