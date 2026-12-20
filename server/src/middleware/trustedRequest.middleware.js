import env from '../config/env.js';

export default function trustedRequest(req, res, next) {
  if (req.get('Origin') !== env.FRONTEND_URL || req.get('X-GridWatch-Request') !== '1') {
    return res.status(403).json({ success: false, message: 'Untrusted request.', data: null });
  }
  if (!req.is('application/json')) {
    return res.status(400).json({ success: false, message: 'JSON required.', data: null });
  }
  next();
}
