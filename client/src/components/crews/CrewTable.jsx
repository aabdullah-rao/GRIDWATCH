import Icon from '../Icon.jsx';
import { CrewStatus } from './CrewStatus.jsx';
import { homeArea, leaders } from './crew.js';

const columns = ['Crew', 'Home Service Area', 'Crew Leader', 'Members', 'Status', 'Actions'];

function CrewRow({ crew, onView, onManage }) {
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
        {crew.is_active && onManage && <button type="button" aria-label={'Manage '+crew.crew_code}
          onClick={e=>onManage({id:crew.crew_id,trigger:e.currentTarget})}>Manage</button>}
      </td>
    </tr>
  );
}

export default function CrewTable({ crews, page, total, totalPages, loading, error, onPage, onView, onManage }) {
  const notice = error ? 'Could not load crews' : loading ? 'Loading field crews' : 'No matching crews';
  return (
    <>
      <table aria-label="Crew directory">
        <thead><tr>{columns.map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>
          {crews?.length ? crews.map(crew => <CrewRow key={crew.crew_id} crew={crew} onView={onView} onManage={onManage} />) :
            <tr><td colSpan={columns.length}>
              <div className="crew-notice" role={error ? 'alert' : 'status'}>
                <Icon name="Field Crews" />
                <strong>{notice}</strong>
                {error && <p>{error}</p>}
                {loading && <p>Retrieving crew records...</p>}
              </div>
            </td></tr>}
        </tbody>
      </table>
      <nav aria-label="Crew pages">
        <span>{total == null ? 'Record count unavailable' : total + (total === 1 ? ' crew' : ' crews')}</span>
        <button type="button" disabled={!total || page <= 1} onClick={() => onPage(page - 1)}>
          <Icon name="previous" />Previous
        </button>
        {total != null && <span aria-current="page">{page}</span>}
        <button type="button" disabled={!total || page >= totalPages} onClick={() => onPage(page + 1)}>
          Next<Icon name="next" />
        </button>
      </nav>
    </>
  );
}
