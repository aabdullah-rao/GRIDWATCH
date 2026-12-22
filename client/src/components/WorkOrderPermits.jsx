import { useAuth } from '../auth/AuthContext.js';
import { hasPermission } from '../auth/session.js';

const time = value => new Date(value).toLocaleString();

export default function WorkOrderPermits({ order, save, can }) {
  const { user } = useAuth();
  const { permits, checklist, status } = order;
  const latest = permits[0];
  const permit_id = latest?.permit_id;
  const submit = action => save('/permits/' + action, { permit_id });
  const review = hasPermission(user, 'safety_permits.review');
  const request = hasPermission(user, 'safety_permits.request');
  const pending = latest?.status === 'Submitted';
  const approved = latest?.status === 'Approved';
  const active = latest?.status === 'Active';
  const open = status !== 'Completed';
  const reasonForm = action => <form className="order-grid" onSubmit={event => {
    event.preventDefault();
    save('/permits/' + action, { permit_id, reason: event.currentTarget.elements.reason.value });
  }}>
    <label>Decision reason<input name="reason" required maxLength={500} /></label>
    <button>{action === 'reject' ? 'Reject permit' : 'Revoke permit'}</button>
  </form>;

  return <section>
    <h3>Safety permit &middot; {latest?.status ?? 'Missing'}</h3>
    <p>Approval records a decision only. It does not certify physical safety.</p>
    {open && request && !pending && !approved && !active && (
      !checklist.length ? <p role="alert">Permit requests require an organization-approved checklist.</p> :
      latest?.status === 'Expired' ? <p>The permit window has ended. Review the schedule.</p> :
      <form className="order-grid" onSubmit={event => {
        event.preventDefault();
        save('/permits/request', { confirmations: new FormData(event.currentTarget).getAll('item') });
      }}>
        {checklist.map(label => <label key={label}><input type="checkbox" required name="item" value={label} /> {label}</label>)}
        <button>Request permit</button>
      </form>)}
    {permits.map(p => <details key={p.permit_id} open={p === latest}>
      <summary>{p.reference} &middot; {p.status}</summary>
      <p>Window: {time(p.valid_from)} to {time(p.valid_until)}</p>
      <p>Requested by #{p.requester_id} at {time(p.requested_at)}</p>
      <ul>{p.checklist.map(item => <li key={item.label}>{item.label} &middot; confirmed</li>)}</ul>
      {p.decision && <p>{p.decision} by #{p.reviewer_id} at {time(p.decided_at)}</p>}
      {p.activated_at && <p>Activated by #{p.activated_by} at {time(p.activated_at)}</p>}
      {p.ended_at && <p>{p.status} by #{p.ended_by} at {time(p.ended_at)}</p>}
      {p.reason && <p>{p.reason}</p>}
    </details>)}
    {review && pending && latest.requester_id !== user.user_id && <>
      <button type="button" onClick={() => submit('approve')}>Approve permit</button>
      {reasonForm('reject')}
    </>}
    {review && (approved || active) && reasonForm('revoke')}
    {review && latest?.status === 'Expired' && !latest.ended_at &&
      <button type="button" onClick={() => submit('expire')}>Record expiry</button>}
    {approved && status === 'In Progress' && can('progress') &&
      <button type="button" onClick={() => submit('activate')}>Activate replacement permit</button>}
    {open && request && (pending || approved) && <p>Saving schedule changes invalidates this permit.</p>}
  </section>;
}
