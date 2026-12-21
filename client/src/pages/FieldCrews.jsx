import { useState } from 'react';
import { Link } from 'react-router';
import Icon from '../components/Icon.jsx';
import CrewTable from '../components/crews/CrewTable.jsx';
import CrewDetails from '../components/crews/CrewDetails.jsx';
import '../styles/crews.css';

const metrics = [
  ['Total Crews', 'Field Crews', 'brand-text'],
  ['Total Technicians', 'helmet', 'assets'],
  ['Active Crews', 'pulse', 'active-status'],
  ['Inactive Crews', 'pause', 'maintenance'],
];

function CrewFilters() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  return (
    <div className="crew-filters" role="search" aria-label="Filter crews">
      <label><Icon name="search" />
        <input type="search" aria-label="Search by crew code or name" placeholder="Search by crew code or name..."
          value={search} onChange={event => setSearch(event.target.value)} />
      </label>
      <label><Icon name="Service Areas" />
        <select aria-label="Home Service Area" disabled aria-describedby="crew-pending">
          <option>Home Service Area</option>
        </select>
      </label>
      <label><Icon name="Assets" />
        <select aria-label="Status" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </label>
      <button type="button" onClick={() => { setSearch(''); setStatus(''); }}>
        <Icon name="filter" />Clear Filters
      </button>
    </div>
  );
}

export default function FieldCrews({ crews = null }) {
  const [dialog, setDialog] = useState(null);
  return (
    <section className="crews" aria-labelledby="crew-title">
      <nav aria-label="Breadcrumb"><Link to="/" aria-label="Home"><Icon name="Dashboard" /></Link> / Field Crews</nav>
      <div className="crew-banner theme-surface">
        <strong className="eyebrow">FIELD CREWS MANAGEMENT</strong>
        <h2 id="crew-title">Field Crew <span>Directory</span></h2>
        <p>View field crews, their leadership, technician members and home service areas.</p>
      </div>
      <dl className="crew-stats">
        {metrics.map(([title, icon, accent]) => (
          <div className="theme-surface" key={title} style={{ '--accent': 'var(--' + accent + ')' }}>
            <dt><Icon name={icon} />{title}</dt>
            <dd>Data unavailable</dd>
          </div>
        ))}
      </dl>
      <section className="crew-panel" aria-labelledby="crew-directory">
        <div className="crew-heading">
          <Icon name="Field Crews" />
          <div><h3 id="crew-directory">Crew Directory</h3><p>Registered field crews and their home service areas.</p></div>
        </div>
        <CrewFilters />
        <CrewTable crews={crews} onView={(crew, trigger) => setDialog({ crew, trigger })} />
      </section>
      {dialog && <CrewDetails {...dialog} onClose={() => setDialog(null)} />}
    </section>
  );
}
