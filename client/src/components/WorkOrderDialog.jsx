import { useEffect, useState } from 'react';
import api from '../services/api.js';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';

function local(value) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

const time = value => new Date(value).toLocaleString();

function Schedule({ order, choices, save, onError }) {
  const [assetId, setAssetId] = useState(order?.asset_id ?? '');
  const area = choices.assets.find(a => a.asset_id === assetId)?.service_area_id;
  const crews = choices.crews.filter(c => c.home_service_area_id === area);

  function submit(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    for (const key of ['scheduled_start','scheduled_end']) {
      const value = data[key];
      const date = new Date(value);
      if (!Number.isFinite(date.getTime()) || local(date) !== value) return onError('Enter valid local times.');
      data[key] = date.toISOString();
    }
    if (data.scheduled_start >= data.scheduled_end || Date.parse(data.scheduled_end) <= Date.now()) {
      return onError('End time must be in the future and after the start.');
    }
    if (!order) data.permit_required = data.permit_required === 'yes';
    save('', data);
  }

  return <form className="order-grid" onSubmit={submit}>
    {!order && <>
      <label>Title<input name="title" maxLength={160} required /></label>
      <label>Asset<select name="asset_id" required value={assetId} onChange={event => setAssetId(event.target.value)}>
        <option value="">Choose an asset</option>
        {choices.assets.map(a => <option key={a.asset_id} value={a.asset_id}>
          {a.asset_tag} - {a.asset_name} ({a.area_name})
        </option>)}
      </select></label>
      <label className="order-wide">Instructions<textarea rows={3} name="instructions" maxLength={4000} required /></label>
      <label className="order-wide">Safety permit<select name="permit_required" required>
        <option value="">Confirm permit requirements</option>
        <option value="yes">Required - execution blocked</option>
        <option value="no">I confirm this work requires no permit</option>
      </select></label>
    </>}
    <label>Crew<select key={area} name="crew_id" defaultValue={order?.crew_id ?? ''} required>
      <option value="">{!area ? 'Choose an asset first' : crews.length ? 'Choose a crew' : 'No active crew in this area'}</option>
      {crews.map(c => <option value={c.crew_id} key={c.crew_id}>{c.crew_name}</option>)}
    </select></label>
    <label>Priority<select name="priority" defaultValue={order?.priority ?? 'medium'}>
      {['low','medium','high','critical'].map(p => <option key={p}>{p}</option>)}
    </select></label>
    <label>Start (local time)<input name="scheduled_start" type="datetime-local" required
      defaultValue={local(order?.scheduled_start)} /></label>
    <label>End (local time)<input name="scheduled_end" type="datetime-local" required
      defaultValue={local(order?.scheduled_end)} /></label>
    <button className="primary-action order-wide" type="submit">{order ? 'Save schedule' : 'Schedule work'}</button>
  </form>;
}

function Execution({ order, save, can }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (order.status !== 'Scheduled' || order.permit_required) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [order.status, order.permit_required]);
  if (order.permit_required) return <p>Permit required. Execution is blocked until permit verification is available.</p>;
  if (order.status === 'Scheduled' && can('progress')) {
    if (now < Date.parse(order.scheduled_start) || now >= Date.parse(order.scheduled_end)) {
      return <p>Work can start only during the scheduled window.</p>;
    }
    return <button type="button" className="primary-action" onClick={() => save('/start', {})}>Start work</button>;
  }
  if (order.status !== 'In Progress') return null;
  return <>
    {can('progress') && order.progress < 99 && <form className="order-grid" onSubmit={event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.currentTarget));
      save('/progress', { progress: Number(data.progress), note: data.note });
    }}>
      <label>Progress (%)<input name="progress" type="number" min={order.progress + 1} max="99" required /></label>
      <label>Progress note<input name="note" maxLength={4000} required /></label>
      <button type="submit">Record progress</button>
    </form>}
    {can('complete') && <form className="order-grid" onSubmit={event => {
      event.preventDefault();
      save('/complete', { note: event.currentTarget.elements.note.value });
    }}>
      <label>Completion notes<textarea name="note" maxLength={4000} required /></label>
      <button type="submit" className="primary-action">Complete work</button>
    </form>}
  </>;
}

export default function WorkOrderDialog({ id, trigger, can, onClose, onSaved }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const path = '/work-orders' + (id ? '/' + id : '');
  const edit = can('update');
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const order = id ? (await api.get(path, { signal })).data.data : null;
      const choices = !id || (edit && order.status === 'Scheduled')
        ? (await api.get('/work-orders/options', { signal })).data.data : null;
      if (!signal.aborted) setInfo({ order, choices });
    }
    load().catch(() => { if (!signal.aborted) setError('Could not load this work order or its scheduling options.'); });
    return () => controller.abort();
  }, [id, edit, path]);

  const order = info?.order;
  async function save(suffix, data) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      const result = await api.request({ url: path + suffix, method: id && !suffix ? 'patch' : 'post', data,
        headers: order ? { 'If-Match': '"' + order.version + '"' } : {} });
      onSaved(result.data.message);
    } catch (e) {
      setError(({ 400: 'Check the required fields and times.', 403: 'This operation is not authorized.',
        404: 'Work order unavailable.', 409: 'The asset or crew may be booked, or the record changed. Check the schedule and reopen the order.',
      })[e.response?.status] ?? 'Unable to confirm the change. Check history before retrying.');
    } finally { setPending(false); }
  }

  return <Modal className="asset-dialog theme-surface" trigger={trigger} aria-labelledby="order-dialog-title"
    onClose={pending ? event => event.preventDefault() : onClose}>
    <div className="asset-title"><Icon name="Work Orders" />
      <h2 id="order-dialog-title">{id ? order?.title ?? 'Work order' : 'New work order'}</h2>
      <button type="button" disabled={pending} onClick={onClose} aria-label="Close dialog"><Icon name="close" /></button>
    </div>
    <fieldset className="order-body" disabled={pending}>
      {!info && !error && <p role="status">Loading...</p>}
      {order && <>
        <strong>#{id} &middot; {order.status} &middot; {order.progress}% &middot; {order.priority} priority</strong>
        <p>{order.asset_tag} - {order.asset_name} &middot; {order.area_name} &middot; {order.crew_name}</p>
        <p>{time(order.scheduled_start)} to {time(order.scheduled_end)}</p>
        <p>{order.instructions}</p>
        <Execution order={order} can={can} save={save} />
      </>}
      {info?.choices && <Schedule choices={info.choices} order={order} save={save} onError={setError} />}
      {error && <p role="alert">{error}</p>}
      {order && <section><h3>Work history</h3>
        <ol>{order.history.map(({ version, action, snapshot, occurred_at, note }) => <li key={version}>
          <strong>{action} &middot; {snapshot.progress}%</strong> &middot; {time(occurred_at)}
          <p>{snapshot.crew_name} &middot; {snapshot.priority} &middot; {time(snapshot.scheduled_start)} to {time(snapshot.scheduled_end)}</p>
          {note && <p>{note}</p>}
        </li>)}</ol>
      </section>}
    </fieldset>
  </Modal>;
}
