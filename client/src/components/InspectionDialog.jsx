import { useEffect, useState } from 'react';
import api from '../services/api.js';
import Icon from './Icon.jsx';
import Modal from './Modal.jsx';
import Schedule from './WorkOrderSchedule.jsx';

function Plan({ options, save, onError }) {
  const [asset, setAsset] = useState('');
  const area = options.assets.find(a => a.asset_id === asset)?.service_area_id;
  const staff = options.technicians.filter(t => t.service_area_id === area);

  function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const [technician_id, crew_id] = fields.get('staff').split('/');
    const times = {};
    for (const key of ['scheduled_start', 'scheduled_end']) {
      const input = fields.get(key);
      const date = new Date(input);
      if (!Number.isFinite(date.getTime()) ||
          new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) !== input) {
        return onError('Enter valid local times.');
      }
      times[key] = date.toISOString();
    }
    if (times.scheduled_start >= times.scheduled_end || Date.parse(times.scheduled_end) <= Date.now()) {
      return onError('Choose an end time after the start and in the future.');
    }
    const checklist = fields.get('checklist').split('\n').map(line => line.trim()).filter(Boolean);
    if (!checklist.length || checklist.length > 50 || checklist.some(line => [...line].length > 250) ||
        new Set(checklist.map(line => line.toLowerCase())).size !== checklist.length) {
      return onError('Enter 1 to 50 distinct checks, each up to 250 characters.');
    }
    save('', { asset_id: asset, technician_id, crew_id, ...times, checklist,
      permit_required: fields.get('permit') === 'yes' });
  }

  return <form className="order-grid" onSubmit={submit}>
    <label>Asset<select name="asset" required value={asset} onChange={e => setAsset(e.target.value)}>
      <option value="">Choose an asset</option>
      {options.assets.map(a => <option key={a.asset_id} value={a.asset_id}>
        {a.asset_tag} - {a.asset_name} ({a.area_name})
      </option>)}
    </select></label>
    <label>Technician<select key={area} name="staff" required>
      <option value="">{!asset ? 'Choose an asset first' : staff.length ? 'Choose technician and crew' : 'No eligible technicians'}</option>
      {staff.map(t => <option key={t.technician_id + '/' + t.crew_id} value={t.technician_id + '/' + t.crew_id}>
        {t.full_name} - {t.crew_name}
      </option>)}
    </select></label>
    <label>Start (local time)<input name="scheduled_start" type="datetime-local" required /></label>
    <label>End (local time)<input name="scheduled_end" type="datetime-local" required /></label>
    <label className="order-wide">Safety permit<select name="permit" required>
      <option value="">Confirm requirements</option>
      <option value="yes">Required - execution blocked</option>
      <option value="no">I confirm no permit is required</option>
    </select></label>
    <label className="order-wide">Required checklist (one check per line)
      <textarea name="checklist" rows={5} required />
    </label>
    <button className="primary-action order-wide" type="submit">Schedule inspection</button>
  </form>;
}

function Assessment({ row, save, onError }) {
  const [results, setResults] = useState({});
  function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const responses = row.checklist.map(({ item_id }) => ({
      item_id, result: results[item_id], finding: fields.get('finding-' + item_id).trim(),
    }));
    if (responses.some(r => r.result === 'Fail' && !r.finding)) return onError('Describe each failed check.');
    save('/complete', { responses, condition_score: fields.get('score'),
      condition_label: fields.get('label'), asset_revision: row.asset_revision });
  }

  return <form onSubmit={submit}>
    {row.checklist.map(item => <fieldset key={item.item_id} className="inspection-check">
      <legend>{item.prompt}</legend>
      <label>Result<select required onChange={e => setResults({ ...results, [item.item_id]: e.target.value })}>
        <option value="">Choose result</option><option>Pass</option><option>Fail</option>
      </select></label>
      <label>Finding<textarea name={'finding-' + item.item_id} required={results[item.item_id] === 'Fail'}
        maxLength={4000} rows={2} /></label>
    </fieldset>)}
    <div className="order-grid">
      <label>Condition score (0-100)<input name="score" type="number" min="0" max="100" step="0.01" required /></label>
      <label>Condition label<input name="label" maxLength={30} required /></label>
    </div>
    <button type="submit" className="primary-action">Complete inspection</button>
  </form>;
}

export default function InspectionDialog({ id, trigger, onClose, can, onSaved }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [finding, setFinding] = useState(null);
  const path = '/inspections' + (id ? '/' + id : '');
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api.get(id ? path : path + '/options', { signal }).then(({ data }) => {
      if (!signal.aborted) setInfo(data.data);
    }).catch(() => { if (!signal.aborted) setError('Unable to load inspection details. Check your access.'); });
    return () => controller.abort();
  }, [id, path]);

  async function corrective(item) {
    setPending(true);
    setError('');
    try {
      const { data } = await api.get('/work-orders/options');
      if (!data.data.assets.some(a => a.asset_id === info.asset_id)) throw new Error();
      setFinding({ item_id: item.item_id, asset_id: info.asset_id, choices: data.data,
        title: ('Correct ' + item.prompt).slice(0, 160), note: item.finding });
    } catch { setError('The asset or scheduling options are unavailable.'); }
    finally { setPending(false); }
  }

  async function save(suffix, body) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      const { data } = await api.post(path + suffix, body, {
        headers: id ? { 'If-Match': '"' + info.version + '"' } : {},
      });
      onSaved(data.message + (data.data.work_order_id ? ' Order #' + data.data.work_order_id : ''));
    } catch (e) {
      setError(({ 400: 'Check all required fields and responses.', 403: 'This operation is not authorized.',
        404: 'This record is no longer available.', 409: 'Check the schedule, availability or changes to the asset. Reopen the inspection before retrying.',
      })[e.response?.status] ?? 'Could not confirm this action. Check history before retrying.');
    } finally { setPending(false); }
  }

  const perform = can('inspections.perform') && !info?.permit_required;
  return <Modal trigger={trigger} className="asset-dialog theme-surface" aria-labelledby="inspection-dialog-title"
    onClose={pending ? event => event.preventDefault() : onClose}>
    <div className="asset-title"><Icon name="Inspections" />
      <h2 id="inspection-dialog-title">{finding ? 'Corrective work order' : id ? 'Inspection #' + id : 'New inspection'}</h2>
      <button disabled={pending} onClick={onClose} aria-label="Close dialog"><Icon name="close" /></button>
    </div>
    <fieldset disabled={pending} className="order-body">
      {!info && !error && <p role="status">Loading...</p>}
      {!id && info && <Plan options={info} save={save} onError={setError} />}
      {id && info && <>
        <strong>{info.asset_tag} - {info.asset_name} &middot; {info.status}</strong>
        <p>{info.technician_name} &middot; {info.crew_name} &middot; {info.area_name}</p>
        <p>{new Date(info.scheduled_start).toLocaleString()} to {new Date(info.scheduled_end).toLocaleString()}</p>
        {finding ? <>
          <Schedule choices={finding.choices} finding={finding} onError={setError}
            save={(_, body) => save('/items/' + finding.item_id + '/work-order', body)} />
          <button onClick={() => { setFinding(null); setError(''); }}>Back to findings</button>
        </> : <>
          {info.permit_required && <p>Execution blocked pending permit verification.</p>}
          {perform && info.status === 'Scheduled' &&
            <button className="primary-action" onClick={() => save('/start', {})}>Start inspection</button>}
          {info.status === 'Completed' && <p>Condition: {info.condition_label} ({info.condition_score}/100)</p>}
          {perform && info.status === 'In Progress' ? <Assessment row={info} save={save} onError={setError} /> :
            info.checklist.map(item => <div className="inspection-check" key={item.item_id}>
              <strong>{item.prompt} &middot; {item.result ?? 'Pending'}</strong>
              {item.finding && <p>{item.finding}</p>}
              {item.work_order_id ? <p>Corrective order #{item.work_order_id}</p> :
                item.result === 'Fail' && can('work_orders.create') &&
                  <button onClick={() => corrective(item)}>Create corrective order</button>}
            </div>)}
          <section><h3>Inspection history</h3><ol>{info.history.map(entry => <li key={entry.version}>
            {entry.action} &middot; {new Date(entry.occurred_at).toLocaleString()}
            {entry.details.work_order_id && ' - order #' + entry.details.work_order_id}
          </li>)}</ol></section>
        </>}
      </>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </Modal>;
}
