import Inventory from '../Inventory.jsx';
import { useEffect, useState } from 'react';
import api from '../../services/api.js';

function Category({ categories, selected }) {
  return <label>Root cause
    <select name="root_cause_category_id" required={selected !== undefined} defaultValue={selected ?? ''}>
      <option value="">{selected === undefined ? 'Select later' : 'Choose a cause'}</option>
      {categories.map(c => <option key={c.root_cause_category_id} value={c.root_cause_category_id}>
        {c.category_name}
      </option>)}
    </select>
  </label>;
}

export default function FieldWork({ user, attempt, pending, setPending, onSaved, outageId }) {
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  const path = '/outages/' + outageId + '/crew-assignments/' + attempt.crew_assignment_id;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api.get(path + '/diagnoses', { signal }).then(({ data }) => {
      if (!signal.aborted) setHistory(data);
    }).catch(() => { if (!signal.aborted) setError('Unable to load the diagnosis history. Reopen this outage.'); });
    return () => controller.abort();
  }, [path]);

  if (!history) return error ? <p role="alert">{error}</p> : <p role="status">Loading field work...</p>;
  const { current_status, revision, categories, records } = history.meta;
  const responding = current_status === 'Response In Progress';
  const repairing = current_status === 'Repair In Progress';
  const canRepair = user.permissions.includes('outages.repair');

  async function save(suffix, body, record) {
    if (pending) return;
    setPending(true);
    setError('');
    const version = revision + (record ? '.' + record.version : '');
    try {
      const result = await api.request({
        method: suffix.endsWith('/root-cause') ? 'patch' : 'post',
        url: path + suffix, data: body, headers: { 'If-Match': '"' + version + '"' },
      });
      onSaved(result.data.message);
    } catch (e) {
      setError(({ 400: 'Check the entered details and selected category.',
        403: 'Field access denied.', 404: 'The requested record is unavailable.',
        409: 'The work record changed. Reopen this outage before continuing.',
      })[e.response?.status] ?? 'Could not confirm this change. Check history before trying again.');
    } finally { setPending(false); }
  }

  return (
    <fieldset className="outage-actions field-work" disabled={pending}>
      <legend>Field work &middot; {attempt.crew_name}</legend>
      {current_status === 'Crew Assigned' && <button type="button" className="primary-action"
        onClick={() => save('/start-response', {})}>Start field response</button>}
      {responding && <form onSubmit={event => {
        event.preventDefault();
        const fields = Object.fromEntries(new FormData(event.currentTarget));
        if (!fields.root_cause_category_id) delete fields.root_cause_category_id;
        save('/diagnoses', fields);
      }}>
        <label>Fault category<input name="fault_category" required maxLength={100} /></label>
        <Category categories={categories} />
        <label>Findings<textarea name="diagnosis_details" rows={3} required /></label>
        <button type="submit" className="primary-action">Record diagnosis</button>
      </form>}
      <h3>Diagnosis history</h3>
      {!records.length && <p>No diagnoses recorded for this assignment.</p>}
      {history.data.map((entry, index) => {
        const record = records[index];
        const url = '/diagnoses/' + record.diagnosis_id;
        const cause = categories.find(c => c.root_cause_category_id === entry.root_cause_category_id);
        return <article key={record.diagnosis_id}>
          <strong>{entry.fault_category}</strong>
          <time dateTime={entry.diagnosed_at}>{new Date(entry.diagnosed_at).toLocaleString()}</time>
          <p>{entry.diagnosis_details}</p>
          <p>Root cause &middot; {cause?.category_name ?? (entry.root_cause_category_id
            ? 'Inactive category #' + entry.root_cause_category_id : 'Not selected')}</p>
          {responding && categories.length > 0 && <form onSubmit={event => {
            event.preventDefault();
            save(url + '/root-cause', Object.fromEntries(new FormData(event.currentTarget)), record);
          }}>
            <Category categories={categories} selected={cause?.root_cause_category_id ?? null} />
            <button type="submit">Save root cause</button>
          </form>}
          {responding && canRepair && <button type="button"
            onClick={() => save(url + '/start-repair', {}, record)}>Start repair</button>}
          {entry.repair_started_at && <p>Repair started {new Date(entry.repair_started_at).toLocaleString()}</p>}
          {repairing && canRepair && entry.repair_activity && <Inventory target={{ outage_id: outageId,
            crew_assignment_id: attempt.crew_assignment_id, diagnosis_id: record.diagnosis_id }} />}
          {entry.repair_activity && <p>{entry.repair_activity}</p>}
          {repairing && canRepair && !entry.repair_completed_at && <form onSubmit={event => {
            event.preventDefault();
            save(url + '/repair-activities', Object.fromEntries(new FormData(event.currentTarget)), record);
          }}>
            <label>Repair activity<textarea name="repair_activity" required rows={2} /></label>
            <button type="submit">Record activity</button>
          </form>}
        </article>;
      })}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
