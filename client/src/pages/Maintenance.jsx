import { maintenanceError } from '../services/maintenanceError.js';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext.js';
import api from '../services/api.js';
import Icon from '../components/Icon.jsx';
import SemanticBadge from '../components/SemanticBadge.jsx';
import MaintenanceDialog from '../components/MaintenanceDialog.jsx';
import '../styles/assets.css';
import '../styles/work-orders.css';
import '../styles/inspections.css';

const initial = { search: '', status: '', due: '', page: 1 };
const tones = { Active: 'green', Paused: 'orange' };

export default function Maintenance() {
  const { user } = useAuth();
  const can = key => user.permissions.includes(key);
  const [query, setQuery] = useState(initial);
  const [result, setResult] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState('');
  const current = result?.query === query ? result : null;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get('/maintenance-plans', { params: query, signal });
        if (!signal.aborted) setResult({ query, ...data });
      } catch (e) {
        if (!signal.aborted) setResult({ query, error: maintenanceError(e, 'Could not retrieve plans.') });
      }
    }, query.search ? 200 : 0);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query, user.user_id]);

  function open(event, id) {
    setNotice('');
    setDialog({ trigger: event.currentTarget, id });
  }

  function saved(message) {
    setNotice(message);
    setQuery(dialog.id ? { ...query } : { ...initial });
    setDialog(null);
  }

  return <section className="assets theme-surface inspections" aria-labelledby="maintenance-plans-title">
    <nav aria-label="Breadcrumb"><Link to="/">Home</Link><Icon name="next" />Maintenance</nav>
    <div className="asset-heading">
      <div className="asset-title"><Icon name="Maintenance" /><div>
        <h2 id="maintenance-plans-title">Preventive Maintenance</h2>
        <p>Plan recurring work and track due dates in Pakistan time.</p>
      </div></div>
      {can('maintenance_plans.create') && <button className="primary-action" disabled={!current || !!current.error} onClick={event => open(event)}>
        <Icon name="plus" />New plan
      </button>}
    </div>
    <div className="asset-panel order-filters">
      <label>Search<input type="search" value={query.search} placeholder="Plan or asset" maxLength={100}
        onChange={e => setQuery({ ...query, search: e.target.value, page: 1 })} /></label>
      <label>Status<select value={query.status} onChange={e => setQuery({ ...query, status: e.target.value, page: 1 })}>
        <option value="">All statuses</option>
        {Object.keys(tones).map(key => <option key={key}>{key}</option>)}
      </select></label>
      <label>Due<select value={query.due} onChange={e => setQuery({ ...query, due:e.target.value, page:1 })}>
        <option value="">All dates</option>
        {['Overdue','Today','Upcoming'].map(value => <option key={value}>{value}</option>)}
      </select></label>
      <button onClick={() => setQuery({ ...initial })}>Clear filters</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {!current ? <p role="status">Loading plans...</p> : current.error ?
      <p role="alert">{current.error} <button onClick={() => setQuery({ ...query })}>Retry</button></p> :
      <div className="asset-results asset-panel">
        <table aria-label="Maintenance">
          <thead><tr>{['Asset','Plan','Next due','Priority','Status','Actions'].map(name =>
            <th key={name} scope="col">{name}</th>)}</tr></thead>
          <tbody>{current.data.map(row => <tr key={row.plan_id}>
            <th scope="row" data-label="Asset">{row.asset_tag}<small>{row.asset_name}</small></th>
            <td data-label="Plan">{row.title}<small>{row.frequency}</small></td>
            <td data-label="Next due">{row.next_due}<small>{row.due}</small></td>
            <td data-label="Priority">{row.priority}</td>
            <td data-label="Status"><SemanticBadge tone={tones[row.status]}>{row.status}</SemanticBadge>
              {row.permit_required && <small>Permit required</small>}</td>
            <td data-label="Actions">
              <button aria-label={'View ' + row.title} onClick={e => open(e, row.plan_id)}>View</button>
            </td>
          </tr>)}</tbody>
        </table>
        {!current.data.length && <p className="asset-notice">No matching plans.</p>}
        <nav aria-label="Plan pages">
          <span>{current.meta.total} plans</span>
          <button disabled={query.page === 1} onClick={() => setQuery({ ...query, page: query.page - 1 })}>Previous</button>
          <span>Page {query.page}</span>
          <button disabled={query.page >= current.meta.totalPages}
            onClick={() => setQuery({ ...query, page: query.page + 1 })}>Next</button>
        </nav>
      </div>}
    {dialog && <MaintenanceDialog {...dialog} can={can} onSaved={saved} onClose={() => setDialog(null)} />}
  </section>;
}
