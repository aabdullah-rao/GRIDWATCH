import { createEmployee, logCreation, ProvisioningError } from '../services/provisioning.service.js';

export async function createUser(req, res) {
  if (req.user.role?.role_name !== 'Administrator') {
    return res.status(403).json({ success: false, message: 'Permission denied.', data: null });
  }
  try {
    const user = await createEmployee(req.body, undefined, req.user.user_id);
    logCreation(req.user.user_id, user);
    res.status(201).json({ success: true, message: 'User created.', data: { user } });
  } catch (error) {
    if (!(error instanceof ProvisioningError)) throw error;
    res.status(error.status).json({ success: false, message: error.message, data: null });
  }
}
