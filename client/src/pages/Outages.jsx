import api from '../services/api.js';
import { useAuth } from '../auth/AuthContext.js';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import Icon from '../components/Icon.jsx';
import OutageFilters from '../components/outages/OutageFilters.jsx';
import OutageTable from '../components/outages/OutageTable.jsx';
import { OutageRegistrationDialog, OutageDetailsDialog } from '../components/outages/OutageDialog.jsx';
import '../styles/outages.css';

const initialQuery = { page: 1, limit: 20, search: '' };

export default function Outages() {
  const [query, setQuery] = useState(initialQuery);
  const [dialog, setDialog] = useState(null);
  const { user } = useAuth();
  const owner = user.role.role_name === 'Consumer-Service Agent' && user.permissions.includes('outages.read');
  const [notice, setNotice] = useState('');
  const [response, setResponse] = useState(null);
  const current = response?.query === query ? response : null;

  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get('/outages', { params: query, signal });
        if (!signal.aborted) setResponse({ query, result: data });
      } catch {
        if (!signal.aborted) setResponse({ query, error: true });
      }
    }, query.search ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, owner]);

  function registered(outage) {
    setDialog(null);
    setNotice('Registered outage ' + outage.outage_reference + '.');
    setQuery({ ...initialQuery, limit: query.limit });
  }

  if (!owner) return <p role="alert">This directory is limited to your own Consumer-Service Agent reports.</p>;

  return (
    <section className="outages theme-surface" aria-labelledby="outages-title">
      <nav aria-label="Breadcrumb"><Link to="/">Home</Link><Icon name="next" />Outages</nav>
      <div className="outage-heading">
        <div className="outage-title">
          <Icon name="Outages" />
          <div>
            <h2 id="outages-title">Outage Directory</h2>
            <p>Track outages you registered.</p>
          </div>
        </div>
        {user.permissions.includes('outages.create') && <button type="button" className="primary-action" aria-haspopup="dialog"
          onClick={event => setDialog({ trigger: event.currentTarget })}>
          <Icon name="plus" />Register Outage
        </button>}
      </div>
      <OutageFilters query={query} onChange={setQuery}
        onClear={() => setQuery({ ...initialQuery, limit: query.limit })} />
      {notice && <p role="status">{notice}</p>}
      {current?.error ? <p role="alert">Could not load outages. <button type="button"
        onClick={() => setQuery({ ...query })}>Retry</button></p> : <OutageTable result={current?.result} query={query} onChange={setQuery}
        onView={(trigger, outage) => setDialog({ trigger, outage })} />}
      {dialog && (dialog.outage
        ? <OutageDetailsDialog {...dialog} onClose={() => setDialog(null)} />
        : <OutageRegistrationDialog {...dialog} onRegistered={registered} onClose={() => setDialog(null)} />)}
    </section>
  );
}
