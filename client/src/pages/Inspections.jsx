import { useNotificationTarget } from './useNotificationTarget.js';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext.js';
import api from '../services/api.js';
import Icon from '../components/Icon.jsx';
import SemanticBadge from '../components/SemanticBadge.jsx';
import InspectionDialog from '../components/InspectionDialog.jsx';
import '../styles/assets.css';
import '../styles/work-orders.css';
import '../styles/inspections.css';

const initial = { search: '', status: '', page: 1 };
const tones = { Scheduled: 'blue', 'In Progress': 'orange', Completed: 'green' };

export default function Inspections() {
  const { user } = useAuth();
  const can = key => user.permissions.includes(key);
  const [query, setQuery] = useState(initial);
  const [result, setResult] = useState(null);
  const target = useNotificationTarget();
  const [dialog, setDialog] = useState(() => target ? { trigger: document.body, id: target } : null);
  const [notice, setNotice] = useState('');
  const current = result?.query === query ? result : null;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get('/inspections', { params: query, signal });
        if (!signal.aborted) setResult({ query, ...data });
      } catch (e) {
        if (!signal.aborted) setResult({ query, error: e.response?.status === 403
          ? 'No inspection areas assigned.' : 'Could not retrieve inspections.' });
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

  return <section className="assets theme-surface inspections" aria-labelledby="inspections-title">
    <nav aria-label="Breadcrumb"><Link to="/">Home</Link><Icon name="next" />Inspections</nav>
    <div className="asset-heading">
      <div className="asset-title"><Icon name="Inspections" /><div>
        <h2 id="inspections-title">Asset Inspections</h2>
        <p>Track scheduled checks, asset condition and corrective work.</p>
      </div></div>
      {can('inspections.schedule') && <button className="primary-action" onClick={event => open(event)}>
        <Icon name="plus" />New inspection
      </button>}
    </div>
    <div className="asset-panel order-filters">
      <label>Search<input type="search" value={query.search} placeholder="Asset, technician or crew" maxLength={100}
        onChange={e => setQuery({ ...query, search: e.target.value, page: 1 })} /></label>
      <label>Status<select value={query.status} onChange={e => setQuery({ ...query, status: e.target.value, page: 1 })}>
        <option value="">All statuses</option>
        {Object.keys(tones).map(key => <option key={key}>{key}</option>)}
      </select></label>
      <button onClick={() => setQuery({ ...initial })}>Clear filters</button>
    </div>
    {query.asset_id && <p>History for asset #{query.asset_id}</p>}
    {notice && <p role="status">{notice}</p>}
    {!current ? <p role="status">Loading inspections...</p> : current.error ?
      <p role="alert">{current.error} <button onClick={() => setQuery({ ...query })}>Retry</button></p> :
      <div className="asset-results asset-panel">
        <table aria-label="Inspections">
          <thead><tr>{['Asset','Scheduled start','Technician','Score','Status','Actions'].map(name =>
            <th key={name} scope="col">{name}</th>)}</tr></thead>
          <tbody>{current.data.map(row => <tr key={row.inspection_id}>
            <th scope="row" data-label="Asset">{row.asset_tag}<small>{row.asset_name}</small></th>
            <td data-label="Scheduled start">{new Date(row.scheduled_start).toLocaleString()}</td>
            <td data-label="Technician">{row.technician_name}<small>{row.crew_name}</small></td>
            <td data-label="Score">{row.condition_score ?? 'Pending'}<small>{row.condition_label}</small></td>
            <td data-label="Status"><SemanticBadge tone={tones[row.status]}>{row.status}</SemanticBadge>
              {row.permit_required && <small>Permit required</small>}</td>
            <td data-label="Actions">
              <button aria-label={'View inspection ' + row.inspection_id} onClick={e => open(e, row.inspection_id)}>View</button>
              <button aria-label={'History for ' + row.asset_tag}
                onClick={() => setQuery({ ...initial, asset_id: row.asset_id })}><Icon name="history" /></button>
            </td>
          </tr>)}</tbody>
        </table>
        {!current.data.length && <p className="asset-notice">No matching inspections.</p>}
        <nav aria-label="Inspection pages">
          <span>{current.meta.total} inspections</span>
          <button disabled={query.page === 1} onClick={() => setQuery({ ...query, page: query.page - 1 })}>Previous</button>
          <span>Page {query.page}</span>
          <button disabled={query.page >= current.meta.totalPages}
            onClick={() => setQuery({ ...query, page: query.page + 1 })}>Next</button>
        </nav>
      </div>}
    {dialog && <InspectionDialog {...dialog} can={can} onSaved={saved} onClose={() => setDialog(null)} />}
  </section>;
}
