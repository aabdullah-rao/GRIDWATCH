import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { useAuth } from '../auth/AuthContext.js';
import api from '../services/api.js';
import Icon from '../components/Icon.jsx';
import '../styles/assets.css';
import '../styles/shifts.css';

const base = '/shift-handover';
const time = value => new Date(value).toLocaleString();
const pair = row => ({ outgoing_shift_id: row.outgoing_shift_id, incoming_shift_id: row.incoming_shift_id });
const kinds = { outage_id: 'Outage', crew_assignment_id: 'Assignment', work_order_id: 'Work order' };
const kind = row => Object.keys(kinds).find(key => row[key]);
const itemKey = row => kind(row) + ':' + row[kind(row)];

function Item({ row }) {
  const key = kind(row);
  return <span>
    <strong>{kinds[key]} #{row[key]} &middot; {row.label}</strong> &middot; {row.status}
    {row.parent_id && <small>Outage #{row.parent_id}</small>}
    {row.permit_required && <small>Permit required: {row.permit?.status ?? 'Missing'}
      {row.permit && <> &middot; {time(row.permit.valid_from)} to {time(row.permit.valid_until)}</>}
      . Verify before execution.</small>}
    {row.deadlines?.map(d => <small key={d.milestone}>{d.milestone} due {time(d.deadline)}
      {d.completed_at && ' / actual ' + time(d.completed_at)}
      {d.breach_detected_at && ' / breach recorded'}</small>)}
  </span>;
}

function Editor({ editor, post }) {
  const { target, choices, draft } = editor;
  const selected = new Set(draft?.items.map(itemKey));
  return <form className="asset-panel" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    post('/draft', { ...target, version: draft?.version ?? 0, notes: form.get('notes'), items: form.getAll('items') });
  }}>
    <h3>Outgoing handover</h3>
    {!choices.length ? <p>No shared pending work in scope.</p> : <>
      <p>Select at least one shared record. Include only notes authorized for this recipient.</p>
      {choices.map(row => <label className="shift-choice" key={itemKey(row)}>
        <input type="checkbox" name="items" value={itemKey(row)} defaultChecked={selected.has(itemKey(row))} />
        <Item row={row} />
      </label>)}
      <label>Operational notes<textarea name="notes" rows={3} maxLength={2000} defaultValue={draft?.notes} /></label>
      <button className="primary-action">Save draft</button>
    </>}
  </form>;
}

function Schedule({ employees, post }) {
  return <form className="asset-panel shift-schedule" onSubmit={event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    for (const key of ['starts_at','ends_at']) data[key] = new Date(data[key]).toISOString();
    post('/schedule', data);
  }}>
    <label>Employee<select name="user_id" required defaultValue=""><option value="">Select employee</option>
      {employees.map(e => <option key={e.user_id} value={e.user_id}>{e.full_name} #{e.user_id} / {e.role_name}</option>)}
    </select></label>
    <label>Start (local)<input name="starts_at" type="datetime-local" required /></label>
    <label>End (local)<input name="ends_at" type="datetime-local" required /></label>
    <button className="primary-action">Schedule shift</button>
  </form>;
}

export default function ShiftHandover() {
  const { user } = useAuth();
  const location = useLocation();
  const [target, setTarget] = useState(location.state?.notificationTarget);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState(null);
  const [editor, setEditor] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const uid = user.user_id;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const result = await api.get(base, { signal });
      if (!signal.aborted) setData(result.data.data);
      if (target) {
        const detail = await api.get(base + '/' + target, { signal });
        if (!signal.aborted) setData({ ...result.data.data, detail: detail.data.data });
      }
    }
    load().catch(() => { if (!signal.aborted) setError('Cannot load shift information. Check access and refresh.'); });
    return () => controller.abort();
  }, [reload, target, uid]);

  function refresh(id) {
    setData(null);
    setEditor(null);
    setError('');
    setTarget(id);
    setReload(value => value + 1);
  }
  async function act(operation) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setError('');
    try { await operation(); }
    catch (e) {
      setError(({ 400: 'Check dates and select at least one valid item for a handover.',
        403: 'Both employees must retain access to every item.', 404: 'Record unavailable.',
        409: 'Check shift timing, overlap or record changes. Refresh before retrying.',
      })[e.response?.status] ?? 'Unable to confirm this operation. Check history before retrying.');
    } finally { setBusy(false); }
  }
  const post = (path, body) => act(async () => {
    const result = await api.post(base + path, body);
    setMessage(result.data.message);
    refresh(result.data.data.handover_id);
  });
  const prepare = (target, draft) => act(async () => {
    const result = await api.get(base + '/choices', { params: target });
    setEditor({ target, draft, choices: result.data.data });
  });
  const { shifts = [], records = [], employees, now, detail } = data ?? {};
  const active = shifts.find(s => s.user_id === uid && s.starts_at <= now && s.ends_at > now);
  const successors = shifts.filter(s => s.user_id !== uid && s.starts_at === active?.ends_at &&
    !records.some(r => r.outgoing_shift_id === active.shift_id && r.incoming_shift_id === s.shift_id));
  return <section className="assets theme-surface shifts">
    <div className="asset-heading">
      <div className="asset-title"><Icon name="Shift Handover" /><div><h2>Shift Handover</h2>
        <p>Receipt does not transfer work or extend permits.</p></div></div>
      <button disabled={busy} onClick={() => { setMessage(''); refresh(); }}>Refresh</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {!data && !error && <p>Loading shifts...</p>}
    {data && <fieldset disabled={busy}>
      {employees ? <Schedule employees={employees} post={post} /> : <>
        <section className="asset-panel"><h3>Outgoing</h3>
          {!active ? <p>No active shift.</p> : !successors.length ? <p>No additional consecutive shifts available.</p> :
            successors.map(s => <button key={s.shift_id} onClick={() => prepare({
              outgoing_shift_id: active.shift_id, incoming_shift_id: s.shift_id,
            })}>Prepare for {s.full_name} #{s.user_id} at {time(s.starts_at)}</button>)}
        </section>
        {editor && <Editor key={editor.target.incoming_shift_id} editor={editor} post={post} />}
        {detail && !editor && <article className="asset-panel">
          <h3>Handover #{detail.handover_id} &middot; {detail.status}</h3>
          <p>From #{detail.sender} to #{detail.recipient} &middot; Changeover {time(detail.changeover)}</p>
          <p className="shift-notes">{detail.notes}</p>
          <h4>Pending items at {detail.submitted_at ? 'submission' : 'draft'}</h4>
          {detail.items.map(row => <p key={itemKey(row)}><Item row={row} /></p>)}
          <h4>Current records</h4>
          {detail.current.map(row => <p key={itemKey(row)}><Item row={row} /></p>)}
          {detail.status === 'Draft' && active?.shift_id === detail.outgoing_shift_id && <>
            <button onClick={() => prepare(pair(detail), detail)}>Edit draft</button>
            <button className="primary-action" onClick={() => post('/' + target + '/submit', { version: detail.version })}>Submit handover</button>
          </>}
          {detail.status === 'Submitted' && uid === detail.recipient &&
            (now < detail.changeover ? <p>Refresh at shift start to acknowledge.</p> :
              <button className="primary-action" onClick={() => post('/' + target + '/acknowledge', { version: detail.version })}>Acknowledge receipt</button>)}
        </article>}
        {['Incoming','Outgoing records','History'].map(title => {
          const list = records.filter(r => (r.status === 'Acknowledged' ? 'History' :
            r.sender === uid ? 'Outgoing records' : 'Incoming') === title);
          return <section className="asset-panel" key={title}><h3>{title}</h3>
            {!list.length && <p>No records.</p>}
            {list.map(r => <div className="shift-row" key={r.handover_id}>
              <span>#{r.handover_id} &middot; {r.status} &middot; From #{r.sender} to #{r.recipient}
                <small>Created {time(r.created_at)} {r.submitted_at && ' / Submitted ' + time(r.submitted_at)}
                  {r.acknowledged_at && ' / Acknowledged ' + time(r.acknowledged_at)}</small></span>
              <button onClick={() => { setMessage(''); refresh(r.handover_id); }}>Review #{r.handover_id}</button>
            </div>)}
          </section>;
        })}
      </>}
      <section className="asset-panel"><h3>Shift schedule</h3>
        {!shifts.length && <p>No shifts scheduled.</p>}
        {shifts.map(s => <div className="shift-row" key={s.shift_id}>
          <span>{s.full_name} #{s.user_id} &middot; {s.role_name}
            <small>{time(s.starts_at)} to {time(s.ends_at)} {s.cancelled_at && ' / Cancelled'}</small></span>
          {employees && !s.cancelled_at && s.starts_at > now &&
            <button onClick={() => post('/schedule/' + s.shift_id + '/cancel', {})}>Cancel shift</button>}
        </div>)}
      </section>
    </fieldset>}
  </section>;
}
