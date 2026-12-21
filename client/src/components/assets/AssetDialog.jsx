import { useEffect, useState } from 'react';
import api from '../../services/api.js';
import Icon from '../Icon.jsx';
import Modal from '../Modal.jsx';
import AssetForm from './AssetForm.jsx';
import AssetStatus from './AssetStatus.jsx';

const sections = [
  ['Asset Identification', 'info', [
    ['asset_tag', 'Asset Tag', 'tag'], ['asset_name', 'Asset Name', 'Assets'],
    ['type_name', 'Asset Type', 'Assets'], ['asset_status', 'Status', 'info'],
  ]],
  ['Infrastructure and Location', 'Service Areas', [
    ['area_name', 'Service Area', 'Service Areas'], ['zone_name', 'Zone', 'Assets'],
    ['feeder_name', 'Feeder', 'bolt'], ['location_description', 'Location Description', 'Service Areas'],
  ]],
  ['Technical Details', 'Administration', [
    ['installation_date', 'Installation Date', 'calendar'], ['rated_capacity', 'Rated Capacity', 'gauge'],
    ['rating_unit', 'Rating Unit', 'Assets'], ['condition_score', 'Condition Score', 'Reports'],
    ['condition_label', 'Condition Label', 'tag'], ['notes', 'Notes', 'document'],
  ]],
  ['Record Information', 'calendar', [
    ['created_at', 'Created At', 'plus'], ['updated_at', 'Updated At', 'history'],
    ['archived_at', 'Archived At', 'calendar'],
  ]],
];

function display(field, value) {
  if (value == null || value === '') return 'Unavailable';
  if (field === 'asset_status') return <AssetStatus value={value} />;
  if (field.endsWith('_at')) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleString();
  }
  return value;
}

// Render only allowlisted fields supplied by the authorized view model.
function AssetDetails({ asset }) {
  return (
    <>
      {sections.map(([title, icon, fields]) => {
        const visible = fields.filter(([name]) => Object.hasOwn(asset, name));
        if (!visible.length) return null;
        return (
          <section key={title} className="asset-panel">
            <h3><Icon name={icon} />{title}</h3>
            <dl>
              {visible.map(([name, heading, symbol]) => (
                <div key={name}>
                  <dt><Icon name={symbol} />{heading}</dt>
                  <dd>{display(name, asset[name])}</dd>
                </div>
              ))}
            </dl>
          </section>
        );
      })}
    </>
  );
}

export default function AssetDialog({ id, trigger, onClose, lookups, onSaved, canEdit, canArchive }) {
  const [asset, setAsset] = useState(null);
  const [mode, setMode] = useState(id ? 'view' : 'create');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    api.get('/assets/' + id, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setAsset(data.data);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Unable to load this asset. Refresh the directory.');
    });
    return () => controller.abort();
  }, [id]);

  function close(event) {
    event?.preventDefault();
    if (!pending) onClose();
  }

  async function archive() {
    if (pending) return;
    setPending(true);
    try {
      await api.delete('/assets/' + id, { data: { revision: asset.revision } });
      onSaved('Asset archived.');
    } catch (failure) {
      setError(failure.response?.status === 409 ? 'This asset changed. Reopen it before archiving.'
        : 'Unable to archive this asset. Refresh the directory.');
    } finally { setPending(false); }
  }

  const editable = asset && asset.asset_status !== 'archived';
  const titles = { create: 'Register Asset', view: 'View Asset', edit: 'Edit Asset', archive: 'Archive Asset' };
  return (
    <Modal trigger={trigger} onClose={close} className="asset-dialog" aria-labelledby="asset-dialog-title">
      <div className="asset-title">
        <Icon name="Assets" />
        <div><h2 id="asset-dialog-title">{titles[mode]}</h2><p>{asset?.asset_tag}</p></div>
        <button type="button" aria-label="Close dialog" disabled={pending} onClick={close}><Icon name="close" /></button>
      </div>
      {error && <p role="alert">{error}</p>}
      {mode === 'view' && !asset && !error && <p role="status">Loading asset...</p>}
      {mode === 'view' && asset && <>
        <AssetDetails asset={asset} />
        <footer>
          {editable && canArchive && <button onClick={() => setMode('archive')}>Archive asset</button>}
          <button onClick={close}>Close</button>
          {editable && canEdit && <button className="primary-action" disabled={!lookups.types}
            onClick={() => setMode('edit')}>Edit asset</button>}
        </footer>
      </>}
      {mode === 'archive' && <>
        <p role="status">Archive {asset.asset_name}? It will be removed from the active directory and lookup lists.</p>
        <footer>
          <button disabled={pending} onClick={close}>Cancel</button>
          <button disabled={pending} className="primary-action" onClick={archive}>Confirm archive</button>
        </footer>
      </>}
      {(mode === 'edit' || mode === 'create') && <AssetForm asset={asset} lookups={lookups} onClose={close}
        onSaved={onSaved} pending={pending} setPending={setPending} />}
    </Modal>
  );
}
