import { useState } from 'react';
import { Link } from 'react-router';
import Icon from '../components/Icon.jsx';
import AssetDialog from '../components/assets/AssetDialog.jsx';
import AssetTable from '../components/assets/AssetTable.jsx';
import { changeSelection, choices, statuses } from '../components/assets/asset.js';
import '../styles/assets.css';

const initial = { search: '', asset_type_id: '', service_area_id: '', zone_id: '', status: '', page: 1 };

// Leave the directory disconnected until scoped reads and creation are available.
const lookups = {};
const result = null;

function Filters({ query, onChange }) {
  const options = choices(lookups, query);
  function update({ target: { name, value } }) {
    onChange({ ...changeSelection(query, name, value), page: 1 });
  }
  return (
    <div className="asset-filters asset-panel" role="search" aria-label="Filter assets">
      <div className="asset-control">
        <Icon name="search" />
        <input type="search" name="search" value={query.search} onChange={update}
          aria-label="Search by asset tag or name" placeholder="Search by asset tag or name..." />
      </div>
      {[
        ['asset_type_id', 'Asset Type', 'All Types'],
        ['service_area_id', 'Service Area', 'All Service Areas'],
        ['zone_id', 'Zone', 'All Zones'],
      ].map(([name, title, placeholder]) => (
        <label key={name}>{title}
          <select name={name} disabled={!options[name]?.length} value={query[name]} onChange={update}>
            <option value="">{placeholder}</option>
            {options[name]?.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
      ))}
      <label>Status
        <select name="status" value={query.status} onChange={update}>
          <option value="">All Statuses</option>
          {Object.entries(statuses).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
        </select>
      </label>
      <button type="button" onClick={() => onChange(initial)}><Icon name="reset" />Clear Filters</button>
    </div>
  );
}

export default function Assets() {
  const [query, setQuery] = useState(initial);
  const [dialog, setDialog] = useState(null);
  return (
    <section className="assets" aria-labelledby="asset-heading">
      <nav aria-label="Breadcrumb"><Link to="/" aria-label="Home"><Icon name="Dashboard" /></Link> / Assets</nav>
      <div className="asset-heading">
        <div className="asset-title">
          <Icon name="Assets" />
          <div>
            <h2 id="asset-heading">Asset Directory</h2>
            <p>A centralized directory of grid assets and equipment.</p>
          </div>
        </div>
        <button type="button" aria-haspopup="dialog" className="primary-action"
          onClick={event => setDialog({ trigger: event.currentTarget })}><Icon name="plus" />Register Asset</button>
      </div>
      <Filters query={query} onChange={setQuery} />
      <AssetTable result={result} page={query.page} onPage={page => setQuery({ ...query, page })}
        onView={(asset, trigger) => setDialog({ asset, trigger })} />
      {dialog && <AssetDialog {...dialog} lookups={lookups} onClose={() => setDialog(null)} />}
    </section>
  );
}
