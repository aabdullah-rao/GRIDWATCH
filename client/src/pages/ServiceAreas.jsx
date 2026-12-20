import { useState } from 'react';
import Icon from '../components/Icon.jsx';
import ServiceAreaTable from '../components/service-areas/ServiceAreaTable.jsx';
import ServiceAreaDialog from '../components/service-areas/ServiceAreaDialog.jsx';
import '../styles/service-areas.css';

export default function ServiceAreas() {
  const [query, setQuery] = useState({ search: '', page: 1, limit: 20 });
  const [dialog, setDialog] = useState(null);
  // Keep an unconnected list distinct from a successful response with zero rows.
  const result = null;

  function changeStatus(event) {
    const next = { ...query, page: 1 };
    if (event.target.value) next.is_active = event.target.value;
    else delete next.is_active;
    setQuery(next);
  }

  function openDialog(event, mode, area) {
    setDialog({ mode, area, trigger: event.currentTarget });
  }

  return (
    <section className="areas" aria-labelledby="directory-heading">
      <div className="areas__heading">
        <div>
          <h2 id="directory-heading"><Icon name="Service Areas" />Service Area Directory</h2>
          <p>Manage the geographic areas that group zones across the grid.</p>
        </div>
        <button className="primary-action" type="button" aria-haspopup="dialog"
          onClick={event => openDialog(event, 'add')}>
          <Icon name="plus" />Add Service Area
        </button>
      </div>
      <div className="areas__panel">
        <div className="areas__filters">
          <label className="areas__search">
            <Icon name="search" />
            <input type="search" aria-label="Search by area code or name"
              placeholder="Search by code or name" value={query.search}
              onChange={event => setQuery({ ...query, page: 1, search: event.target.value })} />
          </label>
          <select aria-label="Filter by status" value={query.is_active ?? ''} onChange={changeStatus}>
            <option value="">All Statuses</option>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </select>
        </div>
        <ServiceAreaTable result={result} onOpen={openDialog}
          onPage={page => setQuery({ ...query, page })} />
      </div>
      {dialog && <ServiceAreaDialog {...dialog} onClose={() => setDialog(null)} />}
    </section>
  );
}
