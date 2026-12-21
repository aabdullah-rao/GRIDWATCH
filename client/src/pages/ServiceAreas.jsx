import { useEffect, useState } from 'react';
import Icon from '../components/Icon.jsx';
import ServiceAreaTable from '../components/service-areas/ServiceAreaTable.jsx';
import ServiceAreaDialog from '../components/service-areas/ServiceAreaDialog.jsx';
import api from '../services/api.js';
import { useAuth } from '../auth/AuthContext.js';
import { hasPermission } from '../auth/session.js';
import '../styles/service-areas.css';

const initialQuery = { search: '', page: 1, limit: 20 };

export default function ServiceAreas() {
  const [query, setQuery] = useState(initialQuery);
  const [dialog, setDialog] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [response, setResponse] = useState({
    query: null, refreshKey: null, result: null, error: null,
  });
  const responseIsCurrent = response.query === query && response.refreshKey === refreshKey;
  const result = responseIsCurrent ? response.result : null;
  const error = responseIsCurrent ? response.error : null;
  const loading = !responseIsCurrent;
  const { user } = useAuth();
  const canCreate = hasPermission(user, 'service_areas.create');
  const canUpdate = hasPermission(user, 'service_areas.update');
  const canArchive = hasPermission(user, 'service_areas.archive');

  useEffect(() => {
    const controller = new AbortController();
    api.get('/service-areas', { params: query, signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (data.success !== true || !Array.isArray(data.data) || !data.meta) {
          throw new Error('Invalid service area response.');
        }
        setResponse({ query, refreshKey, result: { data: data.data, meta: data.meta }, error: null });
      })
      .catch(error => {
        if (error.code === 'ERR_CANCELED') return;
        if (!controller.signal.aborted) {
          setResponse({ query, refreshKey, result: null, error: 'Service areas could not be loaded. Please try again.' });
        }
      });
    return () => controller.abort();
  }, [query, refreshKey]);

  function changeStatus(event) {
    const next = { ...query, page: 1 };
    if (event.target.value) next.is_active = event.target.value;
    else delete next.is_active;
    setQuery(next);
  }

  function openDialog(event, mode, area) {
    setDialog({ mode, area, trigger: event.currentTarget });
  }

  function saved() {
    const created = dialog.mode === 'add';
    setDialog(null);
    if (created) setQuery(initialQuery);
    setRefreshKey(value => value + 1);
  }

  return (
    <section className="areas" aria-labelledby="directory-heading">
      <div className="areas__heading">
        <div>
          <h2 id="directory-heading"><Icon name="Service Areas" />Service Area Directory</h2>
          <p>Manage the geographic areas that group zones across the grid.</p>
        </div>
        {canCreate && <button className="primary-action" type="button" aria-haspopup="dialog"
          onClick={event => openDialog(event, 'add')}>
          <Icon name="plus" />Add Service Area
        </button>}
      </div>
      <div className="areas__panel">
        <div className="areas__filters">
          <label className="areas__search">
            <Icon name="search" />
            <input type="search" aria-label="Search by area code or name"
              placeholder="Search by code or name" maxLength={200} value={query.search}
              onChange={event => setQuery({ ...query, page: 1, search: event.target.value })} />
          </label>
          <select aria-label="Filter by status" value={query.is_active ?? ''} onChange={changeStatus}>
            <option value="">All Statuses</option>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </select>
        </div>
        <ServiceAreaTable result={result} loading={loading} error={error} canUpdate={canUpdate}
          onRetry={() => setRefreshKey(value => value + 1)} onOpen={openDialog}
          onPage={page => setQuery({ ...query, page })} />
      </div>
      {dialog && <ServiceAreaDialog {...dialog} canArchive={canArchive}
        onClose={() => setDialog(null)} onSaved={saved} />}
    </section>
  );
}
