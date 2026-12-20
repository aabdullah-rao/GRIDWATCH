import { isPermission } from '../config/permissions.js';

export function requirePermission(permissionKey) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required.', data: null });
    }

    const { permissions } = req.user;
    if (!isPermission(permissionKey) || !Array.isArray(permissions) ||
        !permissions.includes(permissionKey)) {
      return res.status(403).json({ success: false, message: 'Permission denied.', data: null });
    }
    next();
  };
}
