import { useEffect, useState } from 'react';
import api from '../services/api.js';

function History() {
  const [query, setQuery] = useState({ page: 1 });
  const [response, setResponse] = useState(null);
  const [options, setOptions] = useState({ actions: [], resources: [] });
  const current = response?.query === query ? response : null;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const { data } = await api.get('/audit-logs', { params: query, signal });
        if (!signal.aborted) {
          setOptions({ actions: data.data.actions, resources: data.data.resources });
          setResponse({ query, events: data.data.events, meta: data.meta });
        }
      } catch (error) {
        if (!signal.aborted) setResponse({ query, error: error.response?.status === 403
          ? 'Audit access denied.' : 'Unable to load audit history. Check the filters and try again.' });
      }
    }
    load();
    return () => controller.abort();
  }, [query]);

  function search(event) {
    event.preventDefault();
    const fields = [...new FormData(event.currentTarget)].filter(([, value]) => value.trim());
    setQuery({ ...Object.fromEntries(fields), page: 1 });
  }

  return <div className="areas__panel">
    <form className="audit-filters" onSubmit={search} onReset={() => setQuery({ page: 1 })}>
      <label>Employee name<input type="search" name="actor" maxLength={120} /></label>
      <label>From (UTC)<input type="date" name="from" /></label>
      <label>Through (UTC)<input type="date" name="to" /></label>
      <label>Action<select name="action"><option value="">All actions</option>
        {options.actions.map(key => <option key={key}>{key}</option>)}</select></label>
      <label>Resource<select name="resource"><option value="">All resources</option>
        {options.resources.map(key => <option key={key}>{key}</option>)}</select></label>
      <label>Resource ID<input name="target_id" inputMode="numeric" pattern="[1-9][0-9]{0,18}" /></label>
      <button className="primary-action">Search logs</button><button type="reset">Reset filters</button>
    </form>
    {!current ? <p role="status">Loading audit history...</p>
      : current.error ? <p role="alert">{current.error}</p>
      : !current.events.length ? <p role="status">No matching audit events.</p>
      : <>
        <table className="areas__table" aria-label="Audit history">
          <thead><tr><th>Timestamp (UTC)</th><th>Employee</th><th>Action</th><th>Resource</th><th>Change</th></tr></thead>
          <tbody>{current.events.map(row => <tr key={row.audit_id}>
            <td data-label="Timestamp (UTC)"><time dateTime={row.occurred_at}>{row.occurred_at.slice(0, 19).replace('T', ' ')}</time></td>
            <td data-label="Employee">{row.actor_name} #{row.actor_id}</td>
            <td data-label="Action">{row.action}</td>
            <td data-label="Resource">{row.resource}{row.target_id && ' #' + row.target_id}</td>
            <td data-label="Change">{row.summary}</td>
          </tr>)}</tbody>
        </table>
        <div className="areas__pagination">
          <span>{current.meta.total} events | Page {query.page} of {current.meta.totalPages}</span>
          <button disabled={query.page === 1} onClick={() => setQuery({ ...query, page: query.page - 1 })}>Previous</button>
          <button disabled={query.page >= current.meta.totalPages} onClick={() => setQuery({ ...query, page: query.page + 1 })}>Next</button>
        </div>
      </>}
  </div>;
}

export default function AuditLogs() {
  const [open, setOpen] = useState(false);
  return <details className="account-requests" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Audit Logs</summary>
    {open && <History />}
  </details>;
}
