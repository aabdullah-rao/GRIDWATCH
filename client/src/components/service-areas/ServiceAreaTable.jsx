import Icon from '../Icon.jsx';

export function StatusBadge({ active }) {
  return (
    <span className="area-status" data-active={active}>
      {active ? 'Active' : 'Inactive'}
    </span>
  );
}

function AreaRow({ area, onOpen, canUpdate }) {
  return (
    <tr>
      <th scope="row" data-label="Area Code">{area.area_code}</th>
      <td data-label="Area Name">{area.area_name}</td>
      <td data-label="Description">{area.description || 'No description'}</td>
      <td data-label="Status"><StatusBadge active={area.is_active} /></td>
      <td data-label="Actions">
        <div className="areas__actions">
          <button type="button" aria-haspopup="dialog" aria-label={`View ${area.area_name}`}
            onClick={event => onOpen(event, 'view', area)}>View</button>
          {canUpdate && <button type="button" aria-haspopup="dialog" aria-label={`Edit ${area.area_name}`}
            onClick={event => onOpen(event, 'edit', area)}>Edit</button>}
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
        ? `${total ? (page - 1) * limit + 1 : 0}-${Math.min(page * limit, total)} of ${total} records`
        : 'Record count unavailable'}</span>
      <button type="button" aria-label="Previous page" disabled={!meta || page <= 1}
        onClick={() => onPage(page - 1)}><Icon name="previous" /></button>
      <button type="button" aria-label="Next page" disabled={!meta || page >= totalPages}
        onClick={() => onPage(page + 1)}><Icon name="next" /></button>
    </nav>
  );
}

export default function ServiceAreaTable({ result, loading, error, canUpdate, onRetry, onOpen, onPage }) {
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
            <AreaRow key={area.service_area_id} area={area} onOpen={onOpen} canUpdate={canUpdate} />
          )) : (
            <tr>
              <td colSpan={5}>
                <div className="areas__notice" role={error ? 'alert' : 'status'}>
                  <Icon name="map" />
                  <strong>{error ? 'Unable to load service areas' : loading ? 'Loading service areas' :
                    'No matching service areas'}</strong>
                  {error && <p>{error}</p>}
                  {loading && <p>Retrieving service areas...</p>}
                  {error && <button type="button" onClick={onRetry}>Retry</button>}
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
