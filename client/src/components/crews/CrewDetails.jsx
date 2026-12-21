import Icon from '../Icon.jsx';
import Modal from '../Modal.jsx';
import SemanticBadge from '../SemanticBadge.jsx';
import { CrewStatus, EmploymentStatus } from './CrewStatus.jsx';
import { createdAt, homeArea, leaders, membershipDate } from './crew.js';

function Period({ member }) {
  return (
    <div className="crew-period">
      <span>From {membershipDate(member.valid_from)}</span>
      <span>{member.valid_to === null ? 'No end date' : 'To ' + membershipDate(member.valid_to)}</span>
    </div>
  );
}

function Leadership({ crew }) {
  const leadership = leaders(crew);
  if (!leadership.length) return <p>Leadership information is unconfirmed.</p>;
  return leadership.map(member => (
    <article className="crew-leader" key={member.crew_membership_id}>
      <div className="crew-person">
        <Icon name="person" />
        <div><strong>{member.full_name ?? 'Unavailable'}</strong><small>{member.employee_code ?? 'Unavailable'}</small></div>
      </div>
      <SemanticBadge tone="orange" icon="crown">Crew Leader</SemanticBadge>
      <Period member={member} />
    </article>
  ));
}

function Members({ members }) {
  if (!members) return <p>Member information is unavailable.</p>;
  if (!members.length) return <p>No members to display.</p>;
  return (
    <table aria-label="Crew members">
      <thead><tr>
        {['Technician', 'Employee Code', 'Crew Role', 'Employment Status', 'Membership Period'].map(title =>
          <th scope="col" key={title}>{title}</th>)}
      </tr></thead>
      <tbody>
        {members.map(member => (
          <tr key={member.crew_membership_id}>
            <th scope="row" data-label="Technician">{member.full_name ?? 'Unavailable'}</th>
            <td data-label="Employee Code">{member.employee_code ?? 'Unavailable'}</td>
            <td data-label="Crew Role">{member.is_crew_leader == null ? 'Unavailable' :
              member.is_crew_leader ? 'Crew Leader' : 'Technician'}</td>
            <td data-label="Employment Status"><EmploymentStatus status={member.employment_status} /></td>
            <td data-label="Membership Period"><Period member={member} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function CrewDetails({ crew, trigger, onClose, loading, error }) {
  const code = crew.crew_code ?? 'Unavailable';
  const name = crew.crew_name ?? 'Unavailable';
  const status = <CrewStatus active={crew.is_active} />;
  return (
    <Modal trigger={trigger} onClose={onClose} className="crew-dialog theme-surface" aria-labelledby="crew-details">
      <div className="crew-heading">
        <Icon name="Field Crews" />
        <div><h2 id="crew-details">Crew Details</h2><p>Information about the selected field crew.</p></div>
        <button type="button" aria-label="Close dialog" onClick={onClose}><Icon name="close" /></button>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="crew-banner crew-identity theme-surface">
        <Icon name="Field Crews" />
        <div><strong>{code}</strong><p>{name}</p></div>
        {status}
      </div>
      <h3><Icon name="info" />Crew Information</h3>
      <dl>
        {[
          ['Crew Code', 'Field Crews', code],
          ['Crew Name', 'Field Crews', name],
          ['Home Service Area', 'Service Areas', homeArea(crew)],
          ['Status', 'Assets', status],
          ['Created At', 'calendar', createdAt(crew.created_at)],
        ].map(([label, icon, value]) => (
          <div key={label}><dt><Icon name={icon} />{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      <h3><Icon name="crown" />Crew Leadership</h3>
      {loading ? <p role="status">Loading crew details...</p> : error ? null : <Leadership crew={crew} />}
      <h3><Icon name="Field Crews" />Crew Members{crew.memberCount != null && ' (' + crew.memberCount + ')'}</h3>
      {loading ? <p role="status">Loading crew members...</p> : error ? null : <Members members={crew.members} />}
      <footer><button type="button" onClick={onClose}>Close</button></footer>
    </Modal>
  );
}
