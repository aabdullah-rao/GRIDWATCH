import Icon from '../Icon.jsx';
import { CrewStatus } from './CrewStatus.jsx';
import { homeArea, leaders } from './crew.js';

const columns = ['Crew', 'Home Service Area', 'Crew Leader', 'Members', 'Status', 'Actions'];

function CrewRow({ crew, onView }) {
  const leadership = leaders(crew);
  return (
    <tr>
      <th scope="row" data-label="Crew">
        <div className="crew-person"><Icon name="Field Crews" />
          <div>{crew.crew_code ?? 'Unavailable'}<small>{crew.crew_name ?? 'Unavailable'}</small></div>
        </div>
      </th>
      <td data-label="Home Service Area">{homeArea(crew)}</td>
      <td data-label="Crew Leader">
        {leadership.length ? leadership.map(member => (
          <div className="crew-person" key={member.crew_membership_id}>
            <Icon name="person" /><div>{member.full_name ?? 'Unavailable'}<small>{member.employee_code ?? 'Unavailable'}</small></div>
          </div>
        )) : 'Unconfirmed'}
      </td>
      <td data-label="Members">{crew.memberCount ?? 'Unavailable'}</td>
      <td data-label="Status"><CrewStatus active={crew.is_active} /></td>
      <td data-label="Actions">
        <button type="button" aria-label={'View ' + (crew.crew_code ?? crew.crew_name ?? 'crew')} aria-haspopup="dialog"
          onClick={event => onView(crew, event.currentTarget)}><Icon name="eye" />View</button>
      </td>
    </tr>
  );
}

export default function CrewTable({ crews, onView }) {
  return (
    <>
      <table aria-label="Crew directory">
        <thead><tr>{columns.map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>
          {crews?.length ? crews.map(crew => <CrewRow key={crew.crew_id} crew={crew} onView={onView} />) :
            <tr><td colSpan={columns.length}>
              <div className="crew-notice" role="status">
                <Icon name="Field Crews" />
                <strong>{crews ? 'No matching crews' : 'Crew integration pending'}</strong>
                {!crews && <p id="crew-pending">Crew records, search results and home service area options will appear once the backend is connected.</p>}
              </div>
            </td></tr>}
        </tbody>
      </table>
      <nav aria-label="Crew pages">
        <span>Record count unavailable</span>
        <button type="button" disabled><Icon name="previous" />Previous</button>
        <button type="button" disabled>Next<Icon name="next" /></button>
      </nav>
    </>
  );
}
