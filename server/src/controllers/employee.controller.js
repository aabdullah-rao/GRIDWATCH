import env from '../config/env.js';
import { listEmployees, employeeDetails, updateEmployee } from '../services/employee.service.js';
import { ProvisioningError } from '../services/provisioning.service.js';

export function administrator(req, res, next) {
  if (req.user.role?.role_name !== 'Administrator') {
    return res.status(403).json({ success: false, message: 'Permission denied.', data: null });
  }
  next();
}

function handle(operation) {
  return async (req, res) => {
    try {
      res.json({ success: true, ...await operation(req) });
    } catch (error) {
      if (!(error instanceof ProvisioningError)) throw error;
      res.status(error.status).json({ success: false, message: error.message, data: null });
    }
  };
}

export const list = handle(async req => ({
  message: 'Employees retrieved.', ...await listEmployees(req.query),
}));

export const details = handle(async req => ({
  message: 'Employee retrieved.', data: { user: await employeeDetails(req.params.id) },
}));

export const update = handle(async req => {
  const events = [];
  // Use the existing (manager, event) => true contract. The proposed writer
  // only accepts create events, so never pass updates off as creations.
  const writer = req.app.locals.employeeAudit;
  if ((env.AUDIT_REQUIRED || process.env.AUDIT_REQUIRED === 'true') && !writer) {
    throw new ProvisioningError(503, 'Employee updates require audit storage.');
  }
  const user = await updateEmployee(req.user, req.params.id, req.body, async (tx, event) => {
    if (writer) return writer(tx, event);
    events.push(event);
    return true;
  });
  for (const event of events) console.info(event);
  return { message: 'Employee updated.', data: { user } };
});
