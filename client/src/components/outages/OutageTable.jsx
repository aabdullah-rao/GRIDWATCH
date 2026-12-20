import Icon from '../Icon.jsx';
import SemanticBadge from '../SemanticBadge.jsx';
import { label, columns } from './outage.js';

const risk = {
  low: 'green', minor: 'green', medium: 'yellow', moderate: 'yellow',
  high: 'orange', major: 'orange', critical: 'red',
};
const workflow = {
  New: 'blue', Reported: 'blue', 'Under Review': 'purple', Classified: 'purple',
  'Awaiting Crew': 'yellow', 'Crew Assigned': 'cyan', 'Response In Progress': 'cyan',
  'Repair In Progress': 'cyan', 'Pending Restoration Approval': 'yellow',
  Restored: 'green', Closed: 'muted-green', Cancelled: 'gray',
};

export function OutageValue({ field, value }) {
  if (field === 'created_at') {
    return <time dateTime={value}>{new Date(value).toLocaleString(undefined, {
      dateStyle: 'medium', timeStyle: 'short',
    })}</time>;
  }
  if (field === 'priority' || field === 'severity') {
    const icon = field === 'severity' ? 'Reports' : value === 'low' ? 'check' : 'Outages';
    return <SemanticBadge tone={risk[value]} icon={icon}>{label(value)}</SemanticBadge>;
  }
  if (field === 'current_status') {
    const icon = { Restored: 'check', Closed: 'check', 'Repair In Progress': 'wrench',
      'Awaiting Crew': 'Field Crews', 'Crew Assigned': 'Field Crews' }[value] ?? 'clock';
    return <SemanticBadge tone={workflow[value]} icon={icon}>{value}</SemanticBadge>;
  }
  return field === 'outage_type' ? label(value) : value;
}

function Pagination({ meta, query, onChange }) {
  const { page, limit, total, totalPages } = meta ?? query;
  const first = (page - 1) * limit + 1;
  return (
    <nav className="outage-pages theme-surface" aria-label="Outage pages">
      <span>{meta ? (total && first <= total
        ? 'Showing ' + first + ' to ' + Math.min(page * limit, total) + ' of ' + total + ' outages'
        : total + ' outages') : 'Record count unavailable'}</span>
      <label>Rows per page
        <select disabled={!meta} value={limit}
          onChange={event => onChange({ ...query, page: 1, limit: Number(event.target.value) })}>
          {[5, 10, 20, 50, 100].map(size => <option key={size}>{size}</option>)}
        </select>
      </label>
      <button type="button" aria-label="Previous page" disabled={!meta || page <= 1}
        onClick={() => onChange({ ...query, page: page - 1 })}><Icon name="previous" /></button>
      {totalPages > 0 && <span aria-current="page">{page} / {totalPages}</span>}
      <button type="button" aria-label="Next page" disabled={!meta || page >= totalPages}
        onClick={() => onChange({ ...query, page: page + 1 })}><Icon name="next" /></button>
    </nav>
  );
}

export default function OutageTable({ result, query, onChange, onView }) {
  return (
    <div className="outage-results theme-surface">
      <table aria-label="Outage directory">
        <thead><tr>
          {Object.values(columns).map(title => <th scope="col" key={title}>{title}</th>)}
          <th scope="col">Actions</th>
        </tr></thead>
        <tbody>
          {result?.data.length ? result.data.map(outage => (
            <tr key={outage.outage_id}>
              {Object.entries(columns).map(([field, title]) => (
                <td key={field} data-label={title}><OutageValue field={field} value={outage[field]} /></td>
              ))}
              <td data-label="Actions">
                <button type="button" aria-label={'View Outage ' + outage.outage_reference}
                  aria-haspopup="dialog" onClick={event => onView(event.currentTarget, outage)}>
                  <Icon name="eye" />
                </button>
              </td>
            </tr>
          )) : (
            <tr><td colSpan={7}>
              <div className="outage-notice" role="status">
                <Icon name="Outages" />
                <strong>{result ? 'No matching outages' : 'Outage integration pending'}</strong>
                {!result && <p>Records, search results and filters will be available once the backend is connected.</p>}
              </div>
            </td></tr>
          )}
        </tbody>
      </table>
      <Pagination meta={result?.meta} query={query} onChange={onChange} />
    </div>
  );
}
