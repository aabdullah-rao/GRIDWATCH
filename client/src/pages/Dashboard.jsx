import Sla from '../components/Sla.jsx';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext.js';
import api from '../services/api.js';
import ThemeArtwork from '../components/ThemeArtwork.jsx';
import Icon from '../components/Icon.jsx';
import SummaryCard from '../components/SummaryCard.jsx';
import '../styles/dashboard.css';

function WelcomeHero() {
  return (
    <section className="hero">
      <ThemeArtwork className="hero__art" />
      <p className="eyebrow">Operational Summary</p>
      <h2>Welcome to <strong>Grid<span>Watch</span></strong></h2>
      <p className="hero__description">Track outages, field crew activity and maintenance work in one place.</p>
      <a className="primary-action" href="#metrics">View metrics <Icon name="arrow" /></a>
    </section>
  );
}

function Chart({ title, icon, rows, note, to }) {
  const max = Math.max(1,...rows.map(([,value]) => value));
  return <section className="panel kpi-panel">
    <h2><Icon name={icon} /><Link to={to}>{title}</Link></h2>
    <div>
      {rows.map(([label,value]) => <div className="kpi-row" key={label}>
        <span>{label}</span><meter min="0" max={max} value={value} aria-label={label} /><b>{value}</b>
      </div>)}
      {note && <p>{note}</p>}
    </div>
  </section>;
}

function Metrics({ data }) {
  const {outages,assignments,orders,assets,inspections,plans,accounts,notifications} = data;
  const cards = [
    outages && ['Active outages',outages.active,'outages','Outages','/outages'],
    assignments && ['Active assignments',assignments.active,'crews','Field Crews','/outages'],
    accounts && ['Active accounts',accounts.active,'crews','Administration','/administration'],
    assets && ['Assets in scope',assets.total,'assets','Assets','/assets'],
    orders && ['Maintenance work orders',orders.total,'maintenance','wrench','/work-orders'],
    plans && ['Overdue plans',plans.overdue,'outages','Maintenance','/maintenance-plans'],
    inspections && ['Inspections',inspections.total,'crews','Inspections','/inspections'],
    ['Unread notifications',notifications.unread,'maintenance','Notifications','/notifications'],
  ].filter(Boolean);
  return <>
    <section className="dashboard__cards" aria-label="Operational summary">
      {cards.map(([title,value,variant,icon,to]) =>
        <Link key={title} to={to} className={orders && to==='/work-orders' ? 'order-count' : 'metric-link'}>
          <SummaryCard {...{title,value,variant,icon}} />
        </Link>)}
    </section>
    <div className="dashboard__panels">
      {outages && <>
        <Chart title="Outage status" icon="Outages" to="/outages"
          rows={[['Active',outages.active],['Reported',outages.reported],['Restored',outages.restored],['Closed',outages.closed]]}
          note={'Reported is included in active. Average restoration time ' +
            (outages.average_restoration_minutes == null ? 'unavailable' : outages.average_restoration_minutes + ' min')} />
        <section className="panel kpi-panel">
          <h2><Icon name="history" />Daily outage reports</h2>
          <div><p>{outages.total} reports in the selected period. Showing the last {outages.trend.length} {outages.trend.length === 1 ? 'day' : 'days'}.</p>
            <div className="trend">
              {outages.trend.map(({date,count}) => <div key={date} title={date + ' / ' + count}>
                <b>{count}</b>
                <i style={{height:(100 * count / Math.max(1,...outages.trend.map(d=>d.count)))+'%'}} />
                <time dateTime={date}>{date.slice(5)}</time>
              </div>)}
            </div>
          </div>
        </section>
      </>}
      {assignments && <Chart title="Crew dispatch" icon="Field Crews" to="/outages"
        rows={[['Pending',assignments.pending],['Accepted',assignments.active-assignments.pending]]}
        note={assignments.available == null ? null : assignments.available + ' crews available now for dispatch'} />}
      {orders && <Chart title="Work orders" icon="wrench" to="/work-orders"
        rows={[['Pending',orders.pending],['In progress',orders.in_progress],['Completed',orders.completed],['Overdue',orders.overdue]]}
        note="Overdue includes unfinished orders past their scheduled end." />}
      {plans && <Chart title="Preventive maintenance" icon="Maintenance" to="/maintenance-plans"
        rows={[['Overdue',plans.overdue],['Today',plans.today],['Upcoming',plans.upcoming]]} />}
      {assets && <Chart title="Asset condition" icon="Assets" to="/assets"
        rows={[['Scored',assets.scored],['Unscored',assets.total-assets.scored]]}
        note={assets.average_score == null ? 'No condition scores recorded.' : 'Average condition score ' + assets.average_score + ' / 100'} />}
      {inspections && <Chart title="Inspection results" icon="Inspections" to="/inspections"
        rows={[['Completed',inspections.completed],['Passed checks',inspections.passed_checks],['Failed checks',inspections.failed_checks]]} />}
      {accounts && <Chart title="Accounts" icon="Administration" to="/administration"
        rows={[['Active',accounts.active],['Other',accounts.total-accounts.active]]} />}
      <Chart title="Notifications" icon="Notifications" to="/notifications"
        rows={[['Unread',notifications.unread],['Read',notifications.total-notifications.unread]]} />
    </div>
  </>;
}

function Summary() {
  const [params,setParams] = useState({});
  const [response,setResponse] = useState(null);
  const current = response?.params === params ? response : null;
  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    api.get('/dashboard/summary',{params,signal})
      .then(({data}) => { if (!signal.aborted) setResponse({params,data:data.data}); })
      .catch(() => { if (!signal.aborted) setResponse({params,error:true}); });
    return () => controller.abort();
  },[params]);
  return <>
    <form id="metrics" className="metric-range" onSubmit={event => {
      event.preventDefault();
      setParams(Object.fromEntries(new FormData(event.currentTarget)));
    }} onReset={event => { event.currentTarget.elements.to.min='1000-01-01'; setParams({}); }}>
      <label>From<input name="from" type="date" required min="1000-01-01" max="9999-12-31"
        onChange={e => { e.target.form.elements.to.min=e.target.value || '1000-01-01'; }} /></label>
      <label>To<input name="to" type="date" required max="9999-12-31" /></label>
      <button className="primary-action">Apply dates</button>
      <button type="reset">All dates</button>
      <button type="button" onClick={() => setParams({...params})}>Refresh</button>
    </form>
    <p className="metric-caption">{params.from ? params.from + ' to ' + params.to : 'All dates'} (Pakistan time).
      Filters use report, assignment, schedule start, due and notification dates. Status, availability,
      assets and accounts reflect current records.</p>
    {!current ? <p role="status">Loading dashboard...</p> : current.error ?
      <p role="alert">Unable to load dashboard. Check the dates and refresh.</p> : <><Metrics data={current.data} />
        {current.data.outages && <Sla params={params} dashboard />}</>}
  </>;
}

export default function Dashboard() {
  const {user} = useAuth();
  return <div className="dashboard"><WelcomeHero /><Summary key={[user.user_id,user.role.role_name,...user.permissions].join(':')} /></div>;
}
