import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import api from '../services/api.js';
import Icon from './Icon.jsx';

const fields = [
  ['full_name', 'Full name', 120, 'text'],
  ['email', 'Email address', 254, 'email'],
  ['employee_no', 'Employee number', 30, 'text'],
  ['phone', 'Phone', 30, 'tel'],
];

export default function EmployeeDialog({ id, trigger, roles, canEdit, canAssign, onClose, onSave }) {
  const ref = useRef(null);
  const [person, setPerson] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [editing, setEditing] = useState(!id);
  const [retry, setRetry] = useState(0);
  const creating = !id;
  const locked = person?.account_status === 'locked';
  const active = person?.account_status === 'active' && person.is_active;
  const admin = person?.role.role_name === 'Administrator';

  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => { dialog.close(); trigger.focus(); };
  }, [trigger]);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    api.get('/users/' + id, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setPerson(data.data.user);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Unable to load employee details.');
    });
    return () => controller.abort();
  }, [id, retry]);

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    const values = new FormData(event.currentTarget);
    const body = {};
    for (const [name, label] of fields) {
      if (!values.has(name)) continue;
      const value = values.get(name).trim() || null;
      if (['full_name', 'email'].includes(name) && !value) return setError(label + ' is required.');
      if (creating || value !== person[name]) body[name] = value;
    }
    if (values.has('role_name') && values.get('role_name') !== person?.role.role_name) {
      body.role_name = values.get('role_name');
    }
    if (creating) {
      const password = values.get('password');
      if (!password.trim() || [...password].length < 15 || new TextEncoder().encode(password).length > 1024) {
        return setError('Use at least 15 characters and at most 1024 UTF-8 bytes.');
      }
      body.password = password;
    } else {
      if (values.has('status') && (values.get('status') === 'active') !== active) body.is_active = !active;
      if (!Object.keys(body).length) return setError('Make a change before saving.');
      body.revision = person.revision;
    }
    setPending(true);
    setError('');
    try {
      if (creating) await api.post('/users', body);
      else await api.patch('/users/' + id, body);
      onSave(creating ? 'Employee created.' : 'Employee updated.');
    } catch (failure) {
      const status = failure.response?.status;
      if ([400, 403, 404, 409].includes(status)) setError(failure.response.data?.message || 'Unable to save.');
      else setError('Unable to save the employee. Check the directory before retrying.');
    } finally { setPending(false); }
  }

  return (
    <dialog ref={ref} className="area-dialog employee-dialog" aria-labelledby="employee-title"
      onCancel={event => { event.preventDefault(); if (!pending) onClose(); }}>
      <div className="area-dialog__header">
        <h2 id="employee-title"><Icon name="Administration" />
          {creating ? 'Add Employee' : editing ? 'Edit Employee' : 'Employee Details'}
        </h2>
        <button type="button" aria-label="Close dialog" disabled={pending} onClick={onClose}><Icon name="close" /></button>
      </div>
      {editing ? <form className="area-form" onSubmit={submit}>
        {fields.map(([name, label, maxLength, type]) => (
          <label key={name}>{label}
            <input name={name} type={type} defaultValue={person?.[name] ?? ''} maxLength={maxLength}
              disabled={pending || (!creating && !canEdit)} required={name === 'full_name' || name === 'email'} />
          </label>
        ))}
        <div><label htmlFor="employee-role">Employee role</label>
          <select id="employee-role" name="role_name" required defaultValue={person?.role.role_name ?? ''} disabled={pending || !canAssign}>
            <option value="" disabled>Select a role</option>
            {roles.map(role => <option key={role}>{role}</option>)}
          </select>
        </div>
        {creating ? <div><label htmlFor="initial-password">Initial password</label>
          <input id="initial-password" type="password" name="password" autoComplete="new-password" required disabled={pending}
            aria-describedby="password-hint" />
          <small id="password-hint">At least 15 characters. Maximum 1024 UTF-8 bytes.</small>
        </div> : locked ? <p>Locked accounts require separate recovery.</p> :
          <div><label htmlFor="employee-status">Account status</label>
            <select id="employee-status" name="status" defaultValue={active ? 'active' : 'inactive'} disabled={pending || !canEdit}>
              <option value="active">Active</option><option value="inactive">Inactive</option>
            </select>
          </div>}
        {error && <p role="alert">{error}</p>}
        <div className="area-form__footer">
          <button type="button" disabled={pending} onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-action" disabled={pending}>
            {pending ? 'Saving...' : creating ? 'Create employee' : 'Save changes'}
          </button>
        </div>
      </form> : !person ? <div className="area-form">
        {error ? <><p role="alert">{error}</p><button onClick={() => { setError(''); setRetry(n => n + 1); }}>Retry</button></>
          : <p role="status">Loading employee...</p>}
      </div> : <>
        <dl className="area-details">
          {fields.map(([name, label]) => <div key={name}><dt>{label}</dt><dd>{person[name] || 'Not provided'}</dd></div>)}
          <div><dt>Role</dt><dd>{person.role.role_name}</dd></div>
          <div><dt>Status</dt><dd>{locked ? 'Locked' : active ? 'Active' : 'Inactive'}</dd></div>
        </dl>
        <div className="area-form__footer">
          {admin && <p>Administrator accounts are read-only.</p>}
          <button onClick={onClose}>Close</button>
          {!admin && (canEdit || canAssign) &&
            <button className="primary-action" onClick={() => setEditing(true)}>Edit employee</button>}
        </div>
      </>}
    </dialog>
  );
}
