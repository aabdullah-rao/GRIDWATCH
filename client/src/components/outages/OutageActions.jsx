import { useState } from 'react';
import api from '../../services/api.js';
import { label, priorities, severities } from './outage.js';

export default function OutageActions({ user, workflow, onSaved, pending, setPending }) {
  const [error, setError] = useState('');
  const { outage_id, version, current_status, choices } = workflow;
  const can = key => user.permissions.includes('outages.' + key);
  const dispatcher = user.role.role_name === 'Dispatcher';
  const reviewing = dispatcher && current_status === 'Under Review';
  const submitting = !dispatcher && current_status === 'New' && can('submit_report');
  const starting = dispatcher && current_status === 'Reported' && can('classify');
  const classify = reviewing && can('classify');
  const assess = reviewing && can('update_priority_severity');
  const links = Object.entries(choices).filter(([, rows]) => rows.length);
  if (!(submitting || starting || classify || assess || links.length)) return null;

  async function save(method, suffix, data) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      const response = await api.request({ method, url: '/outages/' + outage_id + suffix,
        data, headers: { 'If-Match': '"' + version + '"' } });
      onSaved(response.data.message);
    } catch (failure) {
      setError(({ 403: 'Access denied.', 404: 'This record is no longer available.',
        409: 'The outage changed or this link already exists. Reopen the report to refresh.',
      })[failure.response?.status] || 'Could not confirm the change. Reopen the report before retrying.');
    } finally {
      setPending(false);
    }
  }

  return (
    <fieldset className="outage-actions" disabled={pending}>
      <legend>Report actions</legend>
      {links.length > 0 && can('associate_affected_resources') && <form onSubmit={event => {
        event.preventDefault();
        save('post', '/affected/' + event.currentTarget.elements.resource.value, {});
      }}>
        <label>Affected resource
          <select name="resource" required>
            <option value="">Choose a zone or asset</option>
            {links.map(([kind, items]) => <optgroup key={kind} label={label(kind)}>
              {items.map(item => <option key={item.id} value={kind + '/' + item.id}>{item.label}</option>)}
            </optgroup>)}
          </select>
        </label>
        <button type="submit">Link resource</button>
      </form>}
      {assess && <form onSubmit={event => {
        event.preventDefault();
        save('patch', '/priority-severity', Object.fromEntries(new FormData(event.currentTarget)));
      }}>
        {Object.entries({ priority: priorities, severity: severities }).map(([field, values]) => (
          <label key={field}>{label(field)}
            <select name={field} defaultValue={workflow[field]}>
              {values.map(value => <option key={value} value={value}>{label(value)}</option>)}
            </select>
          </label>
        ))}
        <button type="submit">Save assessment</button>
      </form>}
      {(submitting || starting) && <button type="button" className="primary-action"
        onClick={() => save('patch', '/status', { to_status: submitting ? 'Reported' : 'Under Review' })}>
        {submitting ? 'Submit report' : 'Start review'}
      </button>}
      {classify && <button type="button" className="primary-action"
        onClick={() => save('post', '/classification', {})}>Classify outage</button>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
