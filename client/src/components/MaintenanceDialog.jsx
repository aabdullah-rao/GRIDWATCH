import { maintenanceError } from '../services/maintenanceError.js';
import { useEffect, useState } from 'react';
import Modal from './Modal.jsx';
import Schedule from './WorkOrderSchedule.jsx';
import api from '../services/api.js';

function PlanForm({ plan, assets, save }) {
  return <form className="order-grid" onSubmit={event => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    if (!plan) body.permit_required = body.permit_required === 'yes';
    save('',body);
  }}>
    {!plan && <>
      <label>Asset<select required name="asset_id">
        <option value="">Select asset</option>
        {assets.map(a => <option key={a.asset_id} value={a.asset_id}>{a.asset_tag} - {a.asset_name} ({a.area_name})</option>)}
      </select></label>
      <label>Safety permit<select required name="permit_required">
        <option value="">Confirm requirements</option>
        <option value="yes">Required - execution blocked</option>
        <option value="no">I confirm no permit is needed</option>
      </select></label>
    </>}
    <label>Title<input required name="title" maxLength={160} defaultValue={plan?.title} /></label>
    <label>Priority<select name="priority" defaultValue={plan?.priority ?? 'medium'}>
      {['low','medium','high','critical'].map(p => <option key={p}>{p}</option>)}
    </select></label>
    <label>Frequency<select name="frequency" defaultValue={plan?.frequency ?? 'monthly'}>
      {['daily','weekly','monthly','quarterly','yearly'].map(f => <option key={f}>{f}</option>)}
    </select></label>
    <label>Next due<input type="date" name="next_due" required defaultValue={plan?.next_due} /></label>
    <label className="order-wide">Instructions<textarea name="instructions" required maxLength={4000}
      defaultValue={plan?.instructions} /></label>
    <button className="primary-action order-wide">{plan ? 'Save changes' : 'Create active plan'}</button>
  </form>;
}

export default function MaintenanceDialog({ id, trigger, can, onSaved, onClose }) {
  const path = '/maintenance-plans' + (id ? '/' + id : '');
  const [info,setInfo] = useState(null);
  const [choices,setChoices] = useState(null);
  const [editing,setEditing] = useState(false);
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api.get(id ? path : path + '/options', { signal:controller.signal })
      .then(({data}) => {
        if (controller.signal.aborted) return;
        if (!id && !data.data.assets.length) {
          setError('No eligible assets in your assigned areas. An active asset, zone and service area are required.');
          return;
        }
        setInfo(data.data);
      })
      .catch(error => {
        if (!controller.signal.aborted) setError(maintenanceError(error,
          id ? 'Unable to load the plan. Reopen it to retry.' : 'Unable to load eligible assets. Reopen the form to retry.'));
      });
    return () => controller.abort();
  },[id,path]);

  async function generate() {
    setPending(true);
    setError('');
    try {
      const { data } = await api.get('/work-orders/options');
      setChoices(data.data);
    } catch { setError('Unable to retrieve eligible crews.'); }
    finally { setPending(false); }
  }

  async function save(suffix,body) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      const {data} = await api.request({ method:id && !suffix ? 'patch' : 'post', url:path+suffix, data:body,
        headers:id ? { 'If-Match':'"' + info.version + '"' } : {} });
      onSaved(data.message);
    } catch (e) {
      const messages = { 400:'Check the form values.',
        409:'Check for stale data, a previously generated date or a schedule conflict. Reopen the plan to refresh.' };
      setError(maintenanceError(e, messages[e.response?.status] ?? 'Unable to confirm changes. Refresh before retrying.'));
    } finally { setPending(false); }
  }

  const active = info?.status === 'Active';
  return <Modal trigger={trigger} className="asset-dialog theme-surface" aria-labelledby="plan-heading"
    onClose={pending ? event => event.preventDefault() : onClose}>
    <div className="asset-title"><h2 id="plan-heading">{id ? info?.title ?? 'Plan' : 'New plan'}</h2>
      <button disabled={pending} onClick={onClose} aria-label="Close dialog">Close</button></div>
    {error && <p role="alert">{error}</p>}
    {!info && !error && <p role="status">Loading...</p>}
    {info && <fieldset className="order-body" disabled={pending}>
      {id && <>
        <p>{info.asset_tag} / {info.area_name} - {info.frequency}, due {info.next_due} ({info.status})</p>
        <p>{info.instructions}</p>
        <p>Priority {info.priority} / {info.permit_required ? 'Permit required - execution blocked' : 'No permit required'}</p>
        {info.inspection && <p>Last inspection: {info.inspection.condition_label} ({info.inspection.condition_score}/100)</p>}
      </>}
      {(!id || editing) ? <PlanForm plan={id ? info : null} assets={info.assets} save={save} /> :
        choices ? <Schedule plan={info} choices={choices} onError={setError}
          save={(_,body) => save('/generate',{ ...body,due_date:info.next_due })} /> :
          can('maintenance_plans.update') && <div className="order-grid">
            <button onClick={() => setEditing(true)}>Edit plan</button>
            <button onClick={() => save(active ? '/pause' : '/activate',{})}>{active ? 'Pause' : 'Activate'}</button>
            {active && can('work_orders.create') &&
              <button className="primary-action order-wide" onClick={generate}>Generate work order</button>}
          </div>}
      {id && <><h3>Maintenance history</h3>
        {info.history.map(h => <details key={h.version}>
          <summary>{new Date(h.occurred_at).toLocaleString()} - {h.action} / due {h.due_date}
            {h.work_order_id && ' / Order #' + h.work_order_id + ' - ' + h.status}</summary>
          <p>{h.snapshot.title} / {h.snapshot.frequency} / {h.snapshot.priority} / {h.snapshot.status}</p>
          <p>{h.snapshot.instructions}</p>
          {h.completed_at && <p>Completed {new Date(h.completed_at).toLocaleString()}</p>}
        </details>)}
      </>}
    </fieldset>}
  </Modal>;
}
