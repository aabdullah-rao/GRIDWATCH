import { useEffect, useState } from 'react';
import api from '../services/api.js';
import '../styles/sla.css';

const display = value => new Date(value).toLocaleString();

function Milestone({ row, now }) {
  const remaining = Date.parse(row.deadline) - now;
  const seconds = Math.ceil(Math.abs(remaining) / 1000);
  const running = !row.completed_at && row.status !== 'Cancelled';
  const status = !running ? row.status : remaining < 0 ? 'Breached'
    : remaining <= row.warning_minutes * 60000 ? 'Approaching' : 'Pending';
  return <li data-status={status}>
    <strong>{row.outage_reference} &middot; {row.milestone}</strong>
    <span>{status}</span>
    <div>Due {display(row.deadline)}</div>
    {running && <div>{Math.floor(seconds / 3600)}h {Math.floor(seconds / 60) % 60}m {seconds % 60}s
      {remaining < 0 ? ' overdue' : ' left'}</div>}
    {row.completed_at && <div>Actual {display(row.completed_at)}</div>}
    {row.breach_detected_at && <div>Breach detected {display(row.breach_detected_at)}</div>}
  </li>;
}

export default function Sla({ params, dashboard = false }) {
  const key = JSON.stringify(params);
  const [response, setResponse] = useState(null);
  const [now, setNow] = useState(0);
  const current = response?.key === key ? response : null;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer, tick;
    async function load() {
      try {
        const { data } = await api.get('/sla', { params: JSON.parse(key), signal });
        if (signal.aborted) return;
        const start = performance.now();
        const clock = Date.parse(data.data.now);
        setNow(clock);
        setResponse({ key, rows: data.data.rows });
        clearInterval(tick);
        if (data.data.rows.some(row => !row.completed_at && row.status !== 'Cancelled')) {
          tick = setInterval(() => setNow(clock + performance.now() - start), 1000);
        }
      } catch {
        if (!signal.aborted) setResponse({ key, error: true });
      }
      if (!signal.aborted) timer = setTimeout(load, 30000);
    }
    load();
    return () => { controller.abort(); clearTimeout(timer); clearInterval(tick); };
  }, [key]);
  return <section className="sla">
    <h3>SLA deadlines</h3>
    {!current ? <p role="status">Loading deadlines...</p> : current.error ?
      <p role="alert">Unable to retrieve SLA deadlines.</p> : !current.rows.length ?
      <p>No tracked milestones for this selection.</p> : <>
        {dashboard && <p>Up to 40 milestones, open deadlines first.</p>}
        <ul>{current.rows.map(row => <Milestone key={row.outage_reference + row.milestone} row={row} now={now} />)}</ul>
      </>}
  </section>;
}

function PolicyForm() {
  const [rows, setRows] = useState(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api.get('/sla/policies', { signal: controller.signal }).then(({ data }) => setRows(data.data))
      .catch(() => { if (!controller.signal.aborted) setMessage('Unable to load policies.'); });
    return () => controller.abort();
  }, []);
  async function publish(event) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    for (const key of ['response_minutes','restoration_minutes','warning_minutes']) body[key] = Number(body[key]);
    setPending(true);
    try {
      const { data } = await api.post('/sla/policies', body);
      setRows(data.data);
      setMessage('Policy published for future classifications.');
    } catch { setMessage('Unable to publish. Verify access and ensure warning time fits both targets.'); }
    finally { setPending(false); }
  }
  return <div className="sla">
    <p>Use approved minutes only. New versions apply at classification. Deadlines run from the reported time.</p>
    {message && <p role="status">{message}</p>}
    {!rows ? !message && <p>Loading policies...</p> : <>
      <form onSubmit={publish}>
        {Object.entries({ priority: ['low','medium','high','critical'], severity: ['minor','moderate','major','critical'] })
          .map(([key, values]) => <label key={key}>{key}<select name={key} required defaultValue="">
            <option value="">Select</option>{values.map(value => <option key={value}>{value}</option>)}
          </select></label>)}
        {['response','restoration','warning'].map(key => <label key={key}>{key} minutes
          <input name={key + '_minutes'} type="number" min="1" max="32768" required /></label>)}
        <button disabled={pending} className="primary-action">Publish policy</button>
      </form>
      {!rows.length && <p>No policies configured.</p>}
      <ul>{rows.map(row => <li key={row.policy_id}><strong>{row.priority} / {row.severity}</strong>
        <div>Response {row.response_minutes} min &middot; Restoration {row.restoration_minutes} min</div>
        <div>Warning {row.warning_minutes} min &middot; Version #{row.policy_id}</div>
      </li>)}</ul>
    </>}
  </div>;
}

export function SlaPolicies() {
  const [open, setOpen] = useState(false);
  return <details className="account-requests" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>SLA policies</summary>
    {open && <PolicyForm />}
  </details>;
}
