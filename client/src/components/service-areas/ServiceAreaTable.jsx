import Icon from '../Icon.jsx';

export function StatusBadge({ active }) {
  return (
    <span className="area-status" data-active={active}>
      {active ? 'Active' : 'Inactive'}
    </span>
  );
}

function AreaRow({ area, onOpen }) {
  return (
    <tr>
      <th scope="row" data-label="Area Code">{area.area_code}</th>
      <td data-label="Area Name">{area.area_name}</td>
      <td data-label="Description">{area.description || 'No description'}</td>
      <td data-label="Status"><StatusBadge active={area.is_active} /></td>
      <td data-label="Actions">
        <div className="areas__actions">
          {['View', 'Edit'].map(action => (
            <button type="button" key={action} aria-haspopup="dialog"
              aria-label={`${action} ${area.area_name}`}
              onClick={event => onOpen(event, action.toLowerCase(), area)}>
              {action}
            </button>
          ))}
        </div>
      </td>
    </tr>
  );
}

function Pagination({ meta, onPage }) {
  const { page, limit, total, totalPages } = meta ?? {};
  return (
    <nav className="areas__pagination" aria-label="Service area pages">
      <span>{meta
        ? `${total ? (page - 1) * limit + 1 : 0}?${Math.min(page * limit, total)} of ${total} records`
        : 'Record count unavailable'}</span>
      <button type="button" aria-label="Previous page" disabled={!meta || page <= 1}
        onClick={() => onPage(page - 1)}><Icon name="previous" /></button>
      <button type="button" aria-label="Next page" disabled={!meta || page >= totalPages}
        onClick={() => onPage(page + 1)}><Icon name="next" /></button>
    </nav>
  );
}

export default function ServiceAreaTable({ result, onOpen, onPage }) {
  return (
    <>
      <table className="areas__table" aria-label="Service areas">
        <thead>
          <tr>
            {['Area Code', 'Area Name', 'Description', 'Status', 'Actions'].map(label =>
              <th key={label} scope="col">{label}</th>)}
          </tr>
        </thead>
        <tbody>
          {result?.data.length ? result.data.map(area => (
            <AreaRow key={area.service_area_id} area={area} onOpen={onOpen} />
          )) : (
            <tr>
              <td colSpan={5}>
                <div className="areas__notice" role="status">
                  <Icon name="map" />
                  {result ? <strong>No matching service areas</strong> : (
                    <>
                      <strong>Service area integration pending</strong>
                      <p>Records, search results and status filters will be available once the service is connected.</p>
                    </>
                  )}
                </div>
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <Pagination meta={result?.meta} onPage={onPage} />
    </>
  );
}
