import Icon from '../Icon.jsx';
import AssetStatus from './AssetStatus.jsx';

const columns = ['Asset', 'Asset Type', 'Location', 'Feeder', 'Condition', 'Status', 'Actions'];

function Row({ asset, onView }) {
  const { asset_name, asset_tag, condition_label, condition_score } = asset;
  return (
    <tr>
      <th scope="row" data-label="Asset">
        <div>{asset_tag}<small>{asset_name}</small></div>
      </th>
      <td data-label="Asset Type"><span><Icon name="Assets" />{asset.type_name ?? 'Unavailable'}</span></td>
      <td data-label="Location"><span><Icon name="Service Areas" />
        <span>{asset.area_name ?? 'Unavailable'}<small>{asset.zone_name ?? 'Unavailable'}</small></span>
      </span></td>
      <td data-label="Feeder">{asset.feeder_name ?? 'Unavailable'}</td>
      <td data-label="Condition">
        <span>{condition_label ?? (condition_score == null ? 'Unavailable' : '')}
          {condition_score != null && '(' + condition_score + ')'}
        </span>
      </td>
      <td data-label="Status"><AssetStatus value={asset.asset_status} /></td>
      <td data-label="Actions">
        <button type="button" aria-label={'View ' + asset_tag} aria-haspopup="dialog"
          onClick={event => onView(asset, event.currentTarget)}><Icon name="eye" />View</button>
      </td>
    </tr>
  );
}

export default function AssetTable({ result, page, onPage, onView }) {
  return (
    <div className="asset-panel asset-results">
      <table aria-label="Asset directory">
        <thead><tr>{columns.map(title => <th scope="col" key={title}>{title}</th>)}</tr></thead>
        <tbody>
          {result?.rows.length ? result.rows.map(asset =>
            <Row key={asset.asset_id} asset={asset} onView={onView} />
          ) : (
            <tr><td colSpan={columns.length}>
              <div className="asset-notice" role="status">
                <Icon name="Assets" />
                <strong>{result ? 'No matching assets' : 'Asset integration pending'}</strong>
                {!result && <p>Records, search results and infrastructure filters are unavailable until the backend is connected.</p>}
              </div>
            </td></tr>
          )}
        </tbody>
      </table>
      <nav aria-label="Asset pages">
        <span>{result ? result.total + ' assets' : 'Record count unavailable'}</span>
        <button type="button" disabled={!result || page === 1} onClick={() => onPage(page - 1)}>
          <Icon name="previous" />Previous
        </button>
        {result && <span aria-current="page">{page}</span>}
        <button type="button" disabled={!result || page >= result.pages} onClick={() => onPage(page + 1)}>
          Next<Icon name="next" />
        </button>
      </nav>
    </div>
  );
}
