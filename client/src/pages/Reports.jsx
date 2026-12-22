import Sla from '../components/Sla.jsx';
import { useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext.js';
import api from '../services/api.js';
import Icon from '../components/Icon.jsx';
import SummaryCard from '../components/SummaryCard.jsx';
import '../styles/dashboard.css';
import '../styles/assets.css';
import '../styles/reports.css';

const variants = ['assets','crews','maintenance','outages'];
const notes = {
  outages:'Durations use recorded recovery times for restored or closed outages. Frequency shows the latest 14 days with reports.',
  crews:'Response time runs from assignment to a recorded response. Crew averages and completed counts use all filtered pages. History times are in Pakistan time.',
  assets:'Current condition only. Unscored assets are excluded from the average.',
  inspections:'Findings count failed checks on completed inspections. Private notes are excluded.',
  orders:'Overdue includes unfinished orders past their scheduled end.',
  maintenance:'Compliance is on-time completions divided by on-time, late and overdue occurrences. Includes generated work and the active next due date. No missed cycles are inferred.',
};
const label = key => key.replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
const display = value => value == null ? 'Unavailable' : typeof value === 'boolean' ? (value ? 'Yes':'No') : String(value);

function Bars({title,rows,field}) {
  const max = Math.max(1,...rows.map(r=>r.count));
  return <section className="panel kpi-panel">
    <h2><Icon name="Reports" />{title}</h2>
    <div>{rows.map(row => <div className="kpi-row" key={row[field]}>
      <span>{row[field]}</span><meter aria-label={row[field]} value={row.count} min="0" max={max} /><b>{row.count}</b>
    </div>)}</div>
  </section>;
}

function Report({definition}) {
  const {type,title,date,statuses} = definition;
  const path = '/reports/'+type;
  const [query,setQuery] = useState({page:1});
  const [response,setResponse] = useState(null);
  const [areas,setAreas] = useState([]);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const current = response?.query === query ? response : null;
  const data = current?.data;
  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    api.get(path,{params:query,signal}).then(({data}) => {
      if (signal.aborted) return;
      setAreas(data.data.areas);
      setResponse({query,data:data.data});
    }).catch(e => {
      if (!signal.aborted) setResponse({query,error:e.response?.status===403 ? 'Access denied.' : 'Unable to load report.'});
    });
    return () => controller.abort();
  },[path,query]);

  function apply(event) {
    event.preventDefault();
    const filters = Object.fromEntries([...new FormData(event.currentTarget)].filter(([,value])=>value));
    if ((filters.from || filters.to) && (!filters.from || !filters.to || filters.from>filters.to)) {
      setError('Choose both dates in chronological order.');
      return;
    }
    setError('');
    setQuery({...filters,page:1});
  }

  async function download() {
    setBusy(true);
    setError('');
    try {
      const params = {...query};
      delete params.page;
      const response = await api.post(path+'/export',{}, {params,responseType:'blob'});
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = type+'.csv';
      anchor.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    } catch (e) {
      setError(e.response?.status===413 ? 'Narrow the filters to 10,000 records or fewer.' : 'Export failed. Refresh and try again.');
    } finally { setBusy(false); }
  }

  return <>
    <form className="metric-range" onSubmit={apply} onReset={() => { setError(''); setQuery({page:1}); }}>
      {date && <>
        <label>{date} from<input type="date" name="from" min="1000-01-01" max="9999-12-31" /></label>
        <label>To<input type="date" name="to" min="1000-01-01" max="9999-12-31" /></label>
      </>}
      {areas.length>0 && <label>Service area<select name="area">
        <option value="">All visible areas</option>
        {areas.map(a=><option key={a.area_id} value={a.area_id}>{a.area}</option>)}
      </select></label>}
      <label>Status<select name="status"><option value="">All statuses</option>
        {statuses.map(value=><option key={value}>{value}</option>)}</select></label>
      <button className="primary-action" disabled={busy}>Apply filters</button>
      <button type="reset" disabled={busy}>Reset</button>
    </form>
    <p className="metric-caption">{notes[type]}</p>
    {error && <p role="alert">{error}</p>}
    {!current ? <p role="status">Loading report...</p> : current.error ?
      <p role="alert">{current.error} <button onClick={()=>setQuery({...query})}>Retry</button></p> : <>
        <div className="asset-heading">
          <h2>{title}</h2>
          <button className="primary-action" disabled={busy || !data.summary.total} onClick={download}>
            {busy ? 'Exporting...' : 'Export CSV'}
          </button>
        </div>
        <p>Applied filters &middot; {query.from ? query.from+' to '+query.to : date ? 'All dates' : 'Current snapshot'}
          {' / '}{query.status || 'All statuses'}{' / '}{areas.find(a=>a.area_id===query.area)?.area ?? 'All visible records'}</p>
        <div className="dashboard__cards">{Object.entries(data.summary).map(([key,value],i) =>
          <SummaryCard key={key} title={label(key)} icon="Reports" variant={variants[i%variants.length]}
            value={value!=null && key==='compliance_percent' ? value+'%' : value} />)}</div>
        {!!data.rows.length && <div className="dashboard__panels">
          <Bars title="Status distribution" rows={data.distribution} field="status" />
          {!!data.frequency.length && <Bars title="Reports per day" rows={data.frequency} field="day" />}
        </div>}
        {type === 'outages' && !!data.rows.length && <Sla params={{ references: data.rows.map(row => row.reference).join(',') }} />}
        <div className="asset-panel asset-results">
          <table aria-label={title}>
            <thead><tr>{data.columns.map(key=><th key={key} scope="col">{label(key)}</th>)}</tr></thead>
            <tbody>{data.rows.map((row,i)=><tr key={i}>{data.columns.map(key=>
              <td key={key} data-label={label(key)}>{display(row[key])}</td>)}</tr>)}</tbody>
          </table>
          {!data.rows.length && <p className="asset-notice">No matching records.</p>}
          <nav aria-label="Report pages">
            <button disabled={busy || query.page===1} onClick={()=>setQuery({...query,page:query.page-1})}>Previous</button>
            <span>Page {query.page} of {data.pages || 1}</span>
            <button disabled={busy || query.page>=data.pages} onClick={()=>setQuery({...query,page:query.page+1})}>Next</button>
          </nav>
        </div>
      </>}
  </>;
}

function Catalog() {
  const [catalog,setCatalog] = useState(null);
  const [selected,setSelected] = useState('');
  const [retry,setRetry] = useState(0);
  useEffect(()=>{
    const controller = new AbortController();
    const {signal} = controller;
    api.get('/reports',{signal}).then(({data})=>{ if (!signal.aborted) setCatalog(data.data); })
      .catch(()=>{ if (!signal.aborted) setCatalog(false); });
    return ()=>controller.abort();
  },[retry]);
  if (catalog===false) return <p role="alert">Reports unavailable. <button onClick={()=>setRetry(retry+1)}>Retry</button></p>;
  if (!catalog) return <p role="status">Loading reports...</p>;
  if (!catalog.length) return <p>No reports available within your current access.</p>;
  const definition = catalog.find(r=>r.type===selected) ?? catalog[0];
  return <>
    <label>Report<select value={definition.type} onChange={e=>setSelected(e.target.value)}>
      {catalog.map(r=><option key={r.type} value={r.type}>{r.title}</option>)}
    </select></label>
    <Report key={definition.type} definition={definition} />
  </>;
}

export default function Reports() {
  const {user} = useAuth();
  return <section className="assets dashboard reports theme-surface">
    <div className="asset-title"><Icon name="Reports" /><div><h2>Operational reports</h2>
      <p>Dates use Pakistan time. CSV includes all matching pages.</p></div></div>
    <Catalog key={[user.user_id,...user.permissions].join(':')} />
  </section>;
}
