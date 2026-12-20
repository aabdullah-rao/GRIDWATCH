import { useState } from 'react';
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
  // No protected router yet. Keep unavailable distinct from a successful empty page.
  const result = null;

  return (
    <section className="outages theme-surface" aria-labelledby="outages-title">
      <nav aria-label="Breadcrumb"><Link to="/">Home</Link><Icon name="next" />Outages</nav>
      <div className="outage-heading">
        <div className="outage-title">
          <Icon name="Outages" />
          <div>
            <h2 id="outages-title">Outage Directory</h2>
            <p>Manage and monitor registered power outages.</p>
          </div>
        </div>
        <button type="button" className="primary-action" aria-haspopup="dialog"
          onClick={event => setDialog({ trigger: event.currentTarget })}>
          <Icon name="plus" />Register Outage
        </button>
      </div>
      <OutageFilters query={query} onChange={setQuery}
        onClear={() => setQuery({ ...initialQuery, limit: query.limit })} />
      <OutageTable result={result} query={query} onChange={setQuery}
        onView={(trigger, outage) => setDialog({ trigger, outage })} />
      {dialog && (dialog.outage
        ? <OutageDetailsDialog {...dialog} onClose={() => setDialog(null)} />
        : <OutageRegistrationDialog {...dialog} onClose={() => setDialog(null)} />)}
    </section>
  );
}
