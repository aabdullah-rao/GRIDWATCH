import { useEffect, useState } from 'react';
import api from '../../services/api.js';

function Confirmation({ name, children }) {
  return <label className="restoration-check"><input name={name} type="checkbox" required />{children}</label>;
}

function Submission({ onSubmit }) {
  const [validation, setValidation] = useState('');
  return <form onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const local = fields.get('recovery');
    const date = new Date(local);
    if (!Number.isFinite(date.getTime()) || date > new Date() ||
        new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) !== local.slice(0, 16)) {
      return setValidation('Enter a valid local recovery time in the past.');
    }
    if (!fields.get('evidence').trim()) return setValidation('Describe how you verified recovery.');
    setValidation('');
    onSubmit({ actual_restoration_at: date.toISOString(), restoration_type: fields.get('type'),
      evidence: fields.get('evidence').trim(), work_confirmed: fields.has('work'),
      safety_confirmed: fields.has('safety'), materials_confirmed: fields.has('materials') });
  }}>
    <label>Restoration type<select required name="type">
      <option value="">Choose type</option>
      <option value="temporary">Temporary</option><option value="permanent">Permanent</option>
    </select></label>
    <label>Actual recovery (local time)<input type="datetime-local" step="1" name="recovery" required /></label>
    <label>Restoration evidence<textarea rows={3} required name="evidence" /></label>
    <Confirmation name="work">Repair work is complete</Confirmation>
    <Confirmation name="safety">Applicable safety checks are complete</Confirmation>
    <Confirmation name="materials">Applicable material checks are complete</Confirmation>
    {validation && <p role="alert">{validation}</p>}
    <button className="primary-action" type="submit">Submit restoration</button>
  </form>;
}

export default function Restoration({ outageId, user, attempts, onSaved, pending, setPending }) {
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  const path = '/outages/' + outageId;
  const supervisor = user.role.role_name === 'Supervisor';
  const can = action => user.permissions.includes('outages.' + action);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api.get(path + '/restorations', { signal }).then(({ data }) => {
      if (!signal.aborted) setHistory(data.data);
    }).catch(() => { if (!signal.aborted) setError('Could not load restoration records.'); });
    return () => controller.abort();
  }, [path]);

  if (!history) return error ? <p role="alert">{error}</p> : <p role="status">Loading restoration history...</p>;
  const { entries, version, current_status } = history;
  const latest = entries[0];
  const accepted = attempts?.find(a => a.assignment_status === 'Accepted');
  const review = supervisor && current_status === 'Pending Restoration Approval' &&
    latest?.decision === 'Pending' && !latest.own;

  async function save(action, body) {
    if (pending) return;
    setPending(true);
    setError('');
    const submit = action === 'submit';
    const endpoint = submit ? '/crew-assignments/' + accepted.crew_assignment_id + '/restorations'
      : '/restorations/' + latest.submission_id + '/' + action;
    const revision = version + '.' + (submit ? accepted.version : latest.assignment_version);
    try {
      const { data } = await api.post(path + endpoint, body, { headers: { 'If-Match': '"' + revision + '"' } });
      onSaved(data.message);
    } catch (failure) {
      setError(({ 400: 'Check the evidence, recovery time and required confirmations.',
        403: 'Restoration access denied.', 404: 'The submission is unavailable.',
        409: 'Check for missing repair activity or changes to this outage. Reopen it to refresh.',
      })[failure.response?.status] ?? 'Could not confirm the change. Check restoration history before retrying.');
    } finally { setPending(false); }
  }

  return <fieldset className="outage-actions field-work restoration" disabled={pending}>
    <legend>Restoration</legend>
    {accepted && current_status === 'Repair In Progress' && can('submit_restoration') && <>
      {latest?.decision === 'Rejected' && <p>Record additional repair activity before resubmitting.</p>}
      <Submission onSubmit={body => save('submit', body)} />
    </>}
    {entries.length === 0 && supervisor && <p>No restoration submitted.</p>}
    {entries.map(entry => <article key={entry.submission_id}>
      <strong>#{entry.submission_id} &middot; {entry.decision} &middot; {entry.restoration_type}</strong>
      <time>Submitted {new Date(entry.submitted_at).toLocaleString()}</time>
      <p>Actual recovery &middot; {new Date(entry.actual_restoration_at).toLocaleString()}</p>
      <p>{entry.evidence}</p>
      <p>Technician confirmed work, safety and material checks.</p>
      {entry.repairs.map(item => <div key={item.diagnosis_id}>
        <p><strong>{item.fault_category}</strong> {item.diagnosis_details}</p>
        <p>{item.repair_activity}</p>
        {item.materials?.map(m => <p key={m.transaction_id}>{m.code} {m.name} &middot; {m.quantity} {m.unit}</p>)}
      </div>)}
      {entry.decided_at && <time>Decision {new Date(entry.decided_at).toLocaleString()}</time>}
      {entry.rejection_reason && <p>Reason &middot; {entry.rejection_reason}</p>}
      {entry === latest && review && <>
        {can('approve_restoration') && <form onSubmit={event => {
          event.preventDefault();
          save('approve', { review_confirmed: event.currentTarget.elements.review.checked });
        }}>
          <Confirmation name="review">I verified the evidence, checks and recovery time</Confirmation>
          <button type="submit" className="primary-action">Approve restoration</button>
        </form>}
        {can('reject_restoration') && <form onSubmit={event => {
          event.preventDefault();
          save('reject', { reason: event.currentTarget.elements.reason.value.trim() });
        }}>
          <label>Reason for return<textarea name="reason" required /></label>
          <button type="submit">Return to repair</button>
        </form>}
      </>}
    </article>)}
    {supervisor && current_status === 'Restored' && latest?.decision === 'Approved' && !latest.own &&
      can('close') && <button type="button" className="primary-action" onClick={() => save('close', {})}>
        Close outage and complete assignment
      </button>}
    {error && <p role="alert">{error}</p>}
  </fieldset>;
}
