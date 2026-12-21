import Icon from '../Icon.jsx';
import { types, priorities, severities, statuses, label } from './outage.js';

const filters = [
  ['outage_type', 'Types', types],
  ['priority', 'Priorities', priorities],
  ['severity', 'Severities', severities],
  ['current_status', 'Statuses', statuses],
];

export default function OutageFilters({ query, onChange, onClear }) {
  function update({ target: { name, value } }) {
    const next = { ...query, page: 1 };
    if (value || name === 'search') next[name] = value;
    else delete next[name];
    onChange(next);
  }

  return (
    <div className="outage-filters theme-surface" role="search" aria-label="Filter outages">
      <div>
        <Icon name="search" />
        <input type="search" name="search" aria-label="Search by outage reference"
          placeholder="Search by outage reference..." value={query.search} onChange={update} />
      </div>
      {filters.map(([name, title, values]) => (
        <select key={name} name={name} aria-label={'Filter by ' + name.replace('_', ' ')}
          value={query[name] ?? ''} onChange={update}>
          <option value="">All {title}</option>
          {values.map(value => <option key={value} value={value}>{label(value)}</option>)}
        </select>
      ))}
      <button type="button" onClick={onClear}><Icon name="reset" />Clear Filters</button>
    </div>
  );
}
