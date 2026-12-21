import { useState } from 'react';
import api from '../../services/api.js';

export default function CrewAssignments({ user, panel, events, pending, setPending, onSaved }) {
  const [error, setError] = useState('');
  const { outage_id, current_status, attempts, version, leader } = panel;
  const dispatch = user.role.role_name === 'Dispatcher';
  const can = key => user.permissions.includes(key);
  const assign = dispatch && can('outages.assign_crew');
  const previous = attempts[0]?.assignment_status === 'Rejected' ? attempts[0] : null;
  const choices = panel.crews.filter(c => c.crew_id !== previous?.crew_id);
  const current = attempts.find(a => a.assignment_status === 'Pending');
  const respond = current && current_status === 'Crew Assigned' && leader;
  const withdraw = current && current_status === 'Crew Assigned' && dispatch && can('assignments.withdraw');

  async function save(action, body, attempt) {
    if (pending) return;
    setPending(true);
    setError('');
    const suffix = attempt ? '/' + attempt.crew_assignment_id + '/' + action : action ? '/' + action : '';
    const revision = version + (attempt ? '.' + attempt.version : '');
    try {
      const response = await api.post('/outages/' + outage_id + '/crew-assignments' + suffix, body,
        { headers: { 'If-Match': '"' + revision + '"' } });
      onSaved(response.data.message);
    } catch (failure) {
      setError(({ 400: 'Check the selected crew and any required reason.',
        403: 'You no longer have access to this assignment.',
        404: 'The crew or assignment is unavailable.',
        409: 'The assignment or availability changed. Reopen the outage to refresh.',
      })[failure.response?.status] || 'Could not confirm this change. Check assignment history before retrying.');
    } finally { setPending(false); }
  }

  return (
    <fieldset className="outage-actions" disabled={pending}>
      <legend>Crew assignments</legend>
      {attempts.map(a => <p key={a.crew_assignment_id}>
        <strong>#{a.crew_assignment_id} {a.crew_name}</strong> &middot; {a.assignment_status}
      </p>)}
      {assign && current_status === 'Classified' &&
        <button type="button" onClick={() => save('queue', {})}>Queue for dispatch</button>}
      {assign && current_status === 'Awaiting Crew' && (choices.length ? (
        <form onSubmit={event => {
          event.preventDefault();
          save(previous ? 'reassign' : '', { crew_id: event.currentTarget.elements.crew.value }, previous);
        }}>
          <label>Eligible crew
            <select name="crew" required>
              <option value="">Choose a crew</option>
              {choices.map(c => <option key={c.crew_id} value={c.crew_id}>{c.crew_code} - {c.crew_name}</option>)}
            </select>
          </label>
          <button type="submit" className="primary-action">{previous ? 'Reassign crew' : 'Assign crew'}</button>
        </form>
      ) : <p>No eligible crew available in your service areas.</p>)}
      {respond && can('assignments.accept') &&
        <button type="button" className="primary-action" onClick={() => save('accept', {}, current)}>
          Accept assignment
        </button>}
      {(withdraw || (respond && can('assignments.reject'))) && <form onSubmit={event => {
        event.preventDefault();
        const reason = event.currentTarget.elements.reason.value.trim();
        if (!reason) return setError('Enter a reason.');
        if (withdraw) save('withdraw', { reason }, current);
        else save('reject', { rejection_reason: reason }, current);
      }}>
        <label>{withdraw ? 'Withdrawal reason' : 'Rejection reason'}<input name="reason" required /></label>
        <button type="submit">{withdraw ? 'Withdraw assignment' : 'Reject assignment'}</button>
      </form>}
      {error && <p role="alert">{error}</p>}
      <h3>Assignment history</h3>
      {events.length ? <ol>{events.map((event, index) => (
        <li key={index}>#{event.assignmentId} {event.from_status && event.from_status + ' to '}{event.to_status}
          {' '}<time dateTime={event.acted_at}>{new Date(event.acted_at).toLocaleString()}</time>
        </li>
      ))}</ol> : <p>No assignment events in scope.</p>}
    </fieldset>
  );
}
