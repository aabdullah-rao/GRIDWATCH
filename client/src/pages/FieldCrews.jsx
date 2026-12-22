import CrewAdmin from '../components/crews/CrewAdmin.jsx';
import { useAuth } from '../auth/AuthContext.js';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import Icon from '../components/Icon.jsx';
import CrewTable from '../components/crews/CrewTable.jsx';
import CrewDetails from '../components/crews/CrewDetails.jsx';
import api from '../services/api.js';
import '../styles/crews.css';

const metrics = [
  ['Total Crews', 'Field Crews', 'brand-text'],
  ['Total Technicians', 'helmet', 'assets'],
  ['Active Crews', 'pulse', 'active-status'],
  ['Inactive Crews', 'pause', 'maintenance'],
];

const initialQuery = { search: '', status: '', home_service_area_id: '', page: 1, limit: 20 };

function CrewFilters({ query, areas, areaError, onChange }) {
  return (
    <div className="crew-filters" role="search" aria-label="Filter crews">
      <label><Icon name="search" />
        <input type="search" aria-label="Search by crew code or name" placeholder="Search by crew code or name..."
          maxLength={100} value={query.search}
          onChange={event => onChange({ ...query, page: 1, search: event.target.value })} />
      </label>
      <label><Icon name="Service Areas" />
        <select aria-label="Home Service Area" disabled={!areas.length} value={query.home_service_area_id}
          onChange={event => onChange({ ...query, page: 1, home_service_area_id: event.target.value })}>
          <option value="">All service areas</option>
          {areas.map(area => <option key={area.service_area_id} value={area.service_area_id}>
            {area.area_name}
          </option>)}
        </select>
      </label>
      <label><Icon name="Assets" />
        <select aria-label="Status" value={query.status}
          onChange={event => onChange({ ...query, page: 1, status: event.target.value })}>
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </label>
      <button type="button" onClick={() => onChange(initialQuery)}>
        <Icon name="filter" />Clear filters
      </button>
      {areaError && <p role="alert">{areaError}</p>}
    </div>
  );
}

export default function FieldCrews() {
  const {user} = useAuth();
  const can = key=>user.role.role_name==='Administrator' && user.permissions.includes('crews.'+key);
  const manage = ['update','deactivate','manage_members','assign_leader'].some(can);
  const [admin,setAdmin] = useState(null);
  const [notice,setNotice] = useState('');
  const [query, updateQuery] = useState(initialQuery);
  const [result, setResult] = useState(null);
  const [areas, setAreas] = useState([]);
  const [areaError, setAreaError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [dialog, setDialog] = useState(null);

  useEffect(() => {
    let active = true;
    api.get('/service-areas', { params: { page: 1, limit: 100 } })
      .then(({ data }) => {
        if (data.success !== true || !Array.isArray(data.data)) throw new Error('Invalid service area response.');
        if (active) setAreas(data.data);
      })
      .catch(() => {
        if (active) setAreaError('Service area filters are temporarily unavailable.');
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const params = { page: query.page, limit: query.limit };
    if (query.search.trim()) params.search = query.search.trim();
    if (query.status) params.status = query.status;
    if (query.home_service_area_id) params.home_service_area_id = query.home_service_area_id;
    api.get('/crews', { params, signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (data.success !== true || !Array.isArray(data.data) || !data.meta || !data.summary) {
          throw new Error('Invalid crew response.');
        }
        setResult({ crews: data.data, meta: data.meta, summary: data.summary });
      })
      .catch(error => {
        if (error.code === 'ERR_CANCELED') return;
        setResult(null);
        setError('Crew records could not be loaded. Please try again.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query]);

  function setQuery(next) {
    if (next===query) return;
    setLoading(true);
    setError(null);
    updateQuery(next);
  }

  async function openCrew(crew, trigger) {
    setDialog({ crew: { ...crew, members: undefined }, trigger, loading: true, error: null });
    try {
      const { data } = await api.get('/crews/' + encodeURIComponent(crew.crew_id));
      if (data.success !== true || data.data?.crew_id !== crew.crew_id ||
          !Array.isArray(data.data.members)) throw new Error('Invalid crew details response.');
      setDialog(current => current?.crew.crew_id === crew.crew_id
        ? { ...current, crew: data.data, loading: false } : current);
    } catch {
      setDialog(current => current?.crew.crew_id === crew.crew_id
        ? { ...current, loading: false, error: 'Crew details could not be loaded. Please try again.' }
        : current);
    }
  }

  return (
    <section className="crews" aria-labelledby="crew-title">
      <nav aria-label="Breadcrumb"><Link to="/" aria-label="Home"><Icon name="Dashboard" /></Link> / Field Crews</nav>
      <div className="crew-banner theme-surface">
        <strong className="eyebrow">FIELD CREWS MANAGEMENT</strong>
        <h2 id="crew-title">Field Crew <span>Directory</span></h2>
        <p>View field crews, their leadership, technician members and home service areas.</p>
      </div>
      <dl className="crew-stats">
        {metrics.map(([title, icon, accent], index) => {
          const values = result && [
            result.summary.totalCrews, result.summary.totalTechnicians,
            result.summary.activeCrews, result.summary.inactiveCrews,
          ];
          return (
            <div className="theme-surface" key={title} style={{ '--accent': 'var(--' + accent + ')' }}>
              <dt><Icon name={icon} />{title}</dt>
              <dd>{values ? values[index] : error ? 'Unavailable' : 'Loading...'}</dd>
            </div>
          );
        })}
      </dl>
      <section className="crew-panel" aria-labelledby="crew-directory">
        <div className="crew-heading">
          <Icon name="Field Crews" />
          <div><h3 id="crew-directory">Crew Directory</h3><p>Registered field crews and their home service areas.</p></div>
          {can('create') && <button onClick={e=>setAdmin({trigger:e.currentTarget})}>New crew</button>}
        </div>
        {notice && <p role="status">{notice}</p>}
        <CrewFilters query={query} areas={areas} areaError={areaError} onChange={setQuery} />
        <CrewTable crews={result?.crews ?? null} page={query.page} total={result?.meta.total}
          totalPages={result?.meta.totalPages} loading={loading} error={error}
          onPage={page => setQuery({ ...query, page })} onView={openCrew} onManage={manage ? setAdmin : null} />
      </section>
      {admin && <CrewAdmin {...admin} onClose={()=>setAdmin(null)} onSaved={message=>{
        setAdmin(null);
        setNotice(message);
        setQuery(admin.id ? {...query} : {...initialQuery});
      }} />}
      {dialog && <CrewDetails {...dialog} onClose={() => setDialog(null)} />}
    </section>
  );
}
