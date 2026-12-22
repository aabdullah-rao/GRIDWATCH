import { SlaPolicies } from '../components/Sla.jsx';
import Inventory from '../components/Inventory.jsx';
import AuditLogs from '../components/AuditLogs.jsx';
import AccountRequests from '../components/AccountRequests.jsx';
import { useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext.js';
import { hasPermission } from '../auth/session.js';
import api from '../services/api.js';
import Icon from '../components/Icon.jsx';
import EmployeeDialog from '../components/EmployeeDialog.jsx';
import '../styles/service-areas.css';
import '../styles/employees.css';

const defaults = { page: 1, limit: 20, search: '', role: '', status: '' };

function statusOf(user) {
  if (user.account_status === 'locked') return 'Locked';
  return user.is_active && user.account_status === 'active' ? 'Active' : 'Inactive';
}

export default function Administration() {
  const { user } = useAuth();
  const [query, setQuery] = useState(defaults);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState('');
  const canAssign = hasPermission(user, 'users.assign_role');
  const canEdit = hasPermission(user, 'users.update');
  const canCreate = hasPermission(user, 'users.create') && canAssign;
  const roles = result?.data.roles ?? [];

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const params = Object.fromEntries(Object.entries(query).filter(([, value]) => value !== ''));
        const { data } = await api.get('/users', { params, signal });
        if (signal.aborted) return;
        if (query.page > 1 && !data.data.users.length) {
          reload({ ...query, page: Math.max(1, data.meta.totalPages) });
          return;
        }
        setResult(data);
      } catch {
        if (!signal.aborted) setError(true);
      }
      if (!signal.aborted) setLoading(false);
    }, query.search ? 220 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query]);

  function reload(next) {
    setLoading(true);
    setError(false);
    setQuery({ ...next });
  }

  function change(key, value) {
    setNotice('');
    reload({ ...query, page: 1, [key]: value });
  }

  function saved(message) {
    setDialog(null);
    setNotice(message);
    reload(query);
  }

  return (
    <section className="areas employees" aria-labelledby="directory-title">
      {user.role.role_name === 'Administrator' && hasPermission(user, 'sla.configure') && <SlaPolicies />}
      {user.role.role_name === 'Administrator' && <Inventory />}
      {user.role.role_name === 'Administrator' && hasPermission(user, 'audit_logs.read') && <AuditLogs />}
      {canCreate && user.role.role_name==='Administrator' && <AccountRequests />}
      <div className="areas__heading">
        <div>
          <h2 id="directory-title"><Icon name="Administration" />Employee Directory</h2>
          <p>Manage employee profiles, roles and account access.</p>
        </div>
        {canCreate && <button className="primary-action" disabled={!roles.length || loading || error}
          onClick={event => setDialog({ trigger: event.currentTarget })}>
          <Icon name="plus" />Add Employee
        </button>}
      </div>
      {notice && <p role="status" className="employee-notice">{notice}</p>}
      <div className="areas__panel">
        <div className="areas__filters">
          <label className="areas__search">
            <Icon name="search" />
            <input type="search" aria-label="Search employees" placeholder="Name, email or employee number"
              maxLength={254} value={query.search} onChange={event => change('search', event.target.value)} />
          </label>
          <select aria-label="Filter by role" value={query.role} onChange={event => change('role', event.target.value)}>
            <option value="">All roles</option>
            {roles.map(role => <option key={role}>{role}</option>)}
          </select>
          <select aria-label="Filter by status" value={query.status} onChange={event => change('status', event.target.value)}>
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="locked">Locked</option>
          </select>
        </div>
        {loading ? <div className="areas__notice" role="status">Loading employees...</div>
          : error ? <div className="areas__notice" role="alert">Unable to load employees.
            <button onClick={() => reload(query)}>Retry</button></div>
          : !result?.data.users.length ? <div className="areas__notice">
            <strong>No matching employees</strong>
            <button onClick={() => reload(defaults)}>Clear filters</button>
          </div> : <>
            <table className="areas__table" aria-label="Employees">
              <thead><tr><th>Employee</th><th>Number</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>{result.data.users.map(person => (
                <tr key={person.user_id}>
                  <td data-label="Employee"><div><strong>{person.full_name}</strong><p>{person.email}</p></div></td>
                  <td data-label="Number">{person.employee_no || 'Unassigned'}</td>
                  <td data-label="Role">{person.role.role_name}</td>
                  <td data-label="Status"><span className="area-status" data-active={statusOf(person) === 'Active'}>
                    {statusOf(person)}</span></td>
                  <td data-label="Actions"><div className="areas__actions">
                    <button aria-label={'View ' + person.full_name}
                      onClick={event => setDialog({ trigger: event.currentTarget, id: person.user_id })}>
                      View
                    </button>
                  </div></td>
                </tr>
              ))}</tbody>
            </table>
            <div className="areas__pagination">
              <span>{result.meta.total} {result.meta.total === 1 ? 'employee' : 'employees'} &middot; Page {query.page} of {result.meta.totalPages}</span>
              <button disabled={query.page === 1} onClick={() => change('page', query.page - 1)}>Previous</button>
              <button disabled={query.page >= result.meta.totalPages} onClick={() => change('page', query.page + 1)}>Next</button>
            </div>
          </>}
      </div>
      {dialog && <EmployeeDialog {...dialog} roles={roles.filter(role => role !== 'Administrator')}
        canAssign={canAssign} canEdit={canEdit} onClose={() => setDialog(null)} onSave={saved} />}
    </section>
  );
}
