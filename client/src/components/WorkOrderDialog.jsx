import Inventory from './Inventory.jsx';
import WorkOrderPermits from './WorkOrderPermits.jsx';
import Schedule from './WorkOrderSchedule.jsx';
import { useEffect, useState } from 'react';
import api from '../services/api.js';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';

const time = value => new Date(value).toLocaleString();

function Execution({ order, save, can }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (order.status !== 'Scheduled' && !order.permit_required) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [order.status, order.permit_required]);
  const permit = order.permits?.[0];
  if (order.permit_required && order.status !== 'Completed') {
    if (now >= Date.parse(order.scheduled_end)) return <p>Execution blocked. The permit window has ended.</p>;
    if (permit?.status !== (order.status === 'Scheduled' ? 'Approved' : 'Active')) {
      return <p>Execution blocked. Permit {permit?.status ?? 'missing'}. {order.status === 'Scheduled'
        ? 'Supervisor approval required.' : 'An active permit is required.'}</p>;
    }
  }
  if (order.status === 'Scheduled' && can('progress')) {
    if (now < Date.parse(order.scheduled_start) || now >= Date.parse(order.scheduled_end)) {
      return <p>Work can start only during the scheduled window.</p>;
    }
    return <button type="button" className="primary-action" onClick={() => save('/start', permit ? { permit_id: permit.permit_id } : {})}>{permit ? 'Activate permit and start work' : 'Start work'}</button>;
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
        {order.permit_required && <WorkOrderPermits order={order} save={save} can={can} />}
        {order.status === 'In Progress' && can('progress') && <Inventory target={{ work_order_id: id }} />}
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
