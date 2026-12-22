import { useNotificationTarget } from './useNotificationTarget.js';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext.js';
import api from '../services/api.js';
import Icon from '../components/Icon.jsx';
import SemanticBadge from '../components/SemanticBadge.jsx';
import WorkOrderDialog from '../components/WorkOrderDialog.jsx';
import '../styles/assets.css';
import '../styles/work-orders.css';

const initial = { search: '', priority: '', status: '', page: 1 };
const tones = { Scheduled: 'blue', 'In Progress': 'orange', Completed: 'green' };

export default function WorkOrders() {
  const { user } = useAuth();
  const [query, setQuery] = useState(initial);
  const [response, setResponse] = useState(null);
  const target = useNotificationTarget();
  const [dialog, setDialog] = useState(() => target ? { trigger: document.body, id: target } : null);
  const [notice, setNotice] = useState('');
  const result = response?.query === query ? response : null;
  const can = key => user.permissions.includes('work_orders.' + key);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get('/work-orders', { params: query, signal });
        if (!signal.aborted) setResponse({ ...data, query });
      } catch (e) {
        if (!signal.aborted) setResponse({ query, error: e.response?.status === 403
          ? 'No authorized work areas. Check your service area access.' : 'Could not load work orders.' });
      }
    }, query.search ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query]);

  function filter(event) {
    setQuery({ ...query, [event.target.name]: event.target.value, page: 1 });
  }

  function open(event, id) {
    setNotice('');
    setDialog({ trigger: event.currentTarget, id });
  }

  function saved(message) {
    setDialog(null);
    setNotice(message);
    setQuery(dialog.id ? { ...query } : { ...initial });
  }

  return (
    <section className="assets theme-surface orders" aria-labelledby="order-title">
      <nav aria-label="Breadcrumb"><Link to="/">Home</Link><Icon name="next" />Work Orders</nav>
      <div className="asset-heading">
        <div className="asset-title"><Icon name="Work Orders" /><div>
          <h2 id="order-title">Work Orders</h2>
          <p>Maintenance schedules, crew progress and completed work.</p>
        </div></div>
        {can('create') && <button className="primary-action" disabled={!!result?.error}
          onClick={event => open(event)}><Icon name="plus" />New work order</button>}
      </div>
      <div className="asset-panel order-filters">
        <label>Search<input name="search" type="search" placeholder="Order, asset or crew" maxLength={100}
          value={query.search} onChange={filter} /></label>
        <label>Status<select name="status" value={query.status} onChange={filter}>
          <option value="">All statuses</option>
          {Object.keys(tones).map(status => <option key={status}>{status}</option>)}
        </select></label>
        <label>Priority<select name="priority" value={query.priority} onChange={filter}>
          <option value="">All priorities</option>
          {['low','medium','high','critical'].map(p => <option key={p}>{p}</option>)}
        </select></label>
        <button onClick={() => setQuery({ ...initial })}>Clear filters</button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {!result ? <p role="status">Loading work orders...</p> : result.error ?
        <p role="alert">{result.error} <button onClick={() => setQuery({ ...query })}>Retry</button></p> :
        <div className="asset-results asset-panel">
          <table aria-label="Work orders">
            <thead><tr>{['Order','Asset','Crew','Priority','Scheduled start','Status','Actions'].map(name =>
              <th key={name} scope="col">{name}</th>)}</tr></thead>
            <tbody>{result.data.map(order => (
              <tr key={order.work_order_id}>
                <th scope="row" data-label="Order">#{order.work_order_id} {order.title}</th>
                <td data-label="Asset">{order.asset_tag}<small>{order.asset_name}</small></td>
                <td data-label="Crew">{order.crew_name}</td>
                <td data-label="Priority">{order.priority}</td>
                <td data-label="Scheduled start">{new Date(order.scheduled_start).toLocaleString()}</td>
                <td data-label="Status"><SemanticBadge tone={tones[order.status]}>{order.status}</SemanticBadge>
                  <small>{order.progress}% complete</small></td>
                <td data-label="Actions"><button aria-label={'View ' + order.title}
                  onClick={event => open(event, order.work_order_id)}>View</button></td>
              </tr>
            ))}</tbody>
          </table>
          {!result.data.length && <p className="asset-notice">No matching work orders.</p>}
          <nav aria-label="Work order pages">
            <span>{result.meta.total} work orders</span>
            <button disabled={query.page === 1} onClick={() => setQuery({ ...query, page: query.page - 1 })}>Previous</button>
            <span>Page {query.page}</span>
            <button disabled={query.page >= result.meta.totalPages}
              onClick={() => setQuery({ ...query, page: query.page + 1 })}>Next</button>
          </nav>
        </div>}
      {dialog && <WorkOrderDialog {...dialog} can={can} onClose={() => setDialog(null)} onSaved={saved} />}
    </section>
  );
}
