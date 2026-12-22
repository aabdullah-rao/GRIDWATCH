import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext.js';
import api from '../services/api.js';
import Icon from '../components/Icon.jsx';
import '../styles/assets.css';

const resources = {
  handover:['shift-handover','shifts.read'],
  outage:['outages','outages.read'],
  inspection:['inspections','inspections.read'],
  work_order:['work-orders','work_orders.read'],
};

export default function Notifications() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [query,setQuery] = useState({ status:'all',page:1 });
  const [result,setResult] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const current = result?.query === query ? result : null;
  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    api.get('/notifications',{params:query,signal}).then(({data}) => {
      if (signal.aborted) return;
      if (!data.data.length && query.page > 1) setQuery({...query,page:query.page-1});
      else setResult({...data,query});
    }).catch(() => {
      if (!signal.aborted) setResult({query,failed:true});
    });
    return () => controller.abort();
  },[query,user.user_id]);

  async function act(item,open=false) {
    setBusy(true);
    setError('');
    try {
      const route = open && '/' + resources[item.related_entity_type][0];
      if (open) await api.get(route + '/' + item.related_entity_id);
      if (!item?.read_at) {
        await api.post('/notifications/' + (item ? item.notification_id + '/read' : 'read-all'),{});
        window.dispatchEvent(new Event('inbox-change'));
        setQuery({...query});
      }
      if (open) navigate(route,{state:{notificationTarget:item.related_entity_id}});
    } catch (e) {
      setError([403,404].includes(e.response?.status) ? 'This record is unavailable or outside your access.' :
        'Could not complete the request. Try again.');
    } finally { setBusy(false); }
  }

  return <section className="assets theme-surface inbox">
    <div className="asset-heading">
      <div className="asset-title"><Icon name="Notifications" /><div>
        <h2>Notifications</h2><p>Assignments, handovers, crew responses and operational alerts</p>
      </div></div>
      <button className="primary-action" disabled={busy} onClick={() => act()}>Mark all as read</button>
    </div>
    <div className="asset-panel inbox-tools">
      {['all','unread','read'].map(status => <button key={status} disabled={busy}
        aria-pressed={status===query.status} onClick={() => setQuery({status,page:1})}>{status}</button>)}
      <button disabled={busy} onClick={() => { setQuery({...query}); window.dispatchEvent(new Event('inbox-change')); }}>Refresh</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {!current ? <p role="status">Loading notifications...</p> : current.failed ?
      <p role="alert">Unable to load notifications. Use Refresh to retry.</p> : <>
        {!current.data.length && <p>No matching notifications.</p>}
        {current.data.map(item => {
          const resource = resources[item.related_entity_type];
          return <article key={item.notification_id} className="asset-panel">
            <div><h3>{item.title} {!item.read_at && <strong>Unread</strong>}</h3>
              <p>{item.message}</p>
              <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time>
            </div>
            <div className="inbox-tools">
              {resource && user.permissions.includes(resource[1]) &&
                <button disabled={busy} onClick={() => act(item,true)}>Open record</button>}
              {!item.read_at && <button disabled={busy} onClick={() => act(item)}>Mark as read</button>}
            </div>
          </article>;
        })}
        <nav className="inbox-tools" aria-label="Notification pages">
          <button disabled={busy || query.page===1} onClick={() => setQuery({...query,page:query.page-1})}>Previous</button>
          Page {query.page}
          <button disabled={busy || !current.meta.hasMore} onClick={() => setQuery({...query,page:query.page+1})}>Next</button>
        </nav>
      </>}
  </section>;
}
