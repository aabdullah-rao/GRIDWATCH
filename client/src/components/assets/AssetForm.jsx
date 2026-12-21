import api from '../../services/api.js';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import Icon from '../Icon.jsx';
import { information, technical, changeSelection, choices, validateAsset } from './asset.js';

const tabs = [
  { title: 'Asset Information', icon: 'info', fields: information },
  { title: 'Technical Details', icon: 'Administration', fields: technical },
];

function Field({ field, value = '', options, error, onChange }) {
  const { name, title, icon, required, lookup, multiline, decimal, hint, type } = field;
  const id = 'asset-' + name;
  const props = {
    id, name, value, required, onChange, 'aria-invalid': !!error,
    'aria-describedby': error ? id + '-error' : lookup && !options?.length ? 'asset-lookups' : undefined,
  };
  return (
    <div className={'asset-field asset-field--' + name}>
      <label htmlFor={id}>{title}{required && <span aria-hidden="true"> *</span>}</label>
      <div className="asset-control">
        <Icon name={icon} />
        {lookup ? (
          <select {...props} disabled={!options?.length}>
            <option value="">Select {title.toLowerCase()}{name === 'feeder_id' && ' (optional)'}</option>
            {options?.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        ) : multiline ? (
          <textarea {...props} rows={3} placeholder={hint} />
        ) : (
          <input {...props} type={type ?? 'text'} inputMode={decimal ? 'decimal' : undefined} placeholder={hint} />
        )}
      </div>
      {multiline && field.limit && <small>{[...value].length} / {field.limit}</small>}
      {error && <p role="alert" id={id + '-error'}>{error}</p>}
    </div>
  );
}

export default function AssetForm({ lookups, onClose, asset, pending, setPending, onSaved }) {
  const [active, setActive] = useState(0);
  const [values, setValues] = useState(() => ({
    ...Object.fromEntries([...information, ...technical].map(({ name }) => [name, asset?.[name] ?? ''])),
    asset_status: asset?.asset_status ?? 'active',
  }));
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState('');
  const options = choices(lookups, values);

  if (asset?.feeder_id && values.zone_id === asset.zone_id &&
      !options.feeder_id?.some(item => item.id === asset.feeder_id)) {
    options.feeder_id = [...(options.feeder_id ?? []), {
      id: asset.feeder_id, label: (asset.feeder_name ?? 'Current feeder') + ' (inactive)',
    }];
  }

  function change({ target: { name, value } }) {
    setValues(current => changeSelection(current, name, value));
    setErrors(current => ({ ...current, [name]: undefined,
      ...(name === 'service_area_id' && { zone_id: undefined }) }));
    setFailure('');
  }

  function selectTab(index) {
    setActive(index);
    document.getElementById('asset-tab-' + index).focus();
  }

  function navigate(event) {
    const index = { ArrowRight: 1 - active, ArrowLeft: 1 - active, Home: 0, End: 1 }[event.key];
    if (index !== undefined) {
      event.preventDefault();
      selectTab(index);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    if (active === 0) return selectTab(1);
    const form = event.currentTarget;
    const issues = validateAsset(values, options, form.elements.installation_date.validity.badInput);
    const first = Object.keys(issues)[0];
    // Reveal the correct panel before focusing a previously hidden control.
    flushSync(() => {
      setErrors(issues);
      if (first) setActive(information.some(field => field.name === first) ? 0 : 1);
    });
    if (first) {
      form.elements.namedItem(first).focus();
      return;
    }
    const body = {};
    for (const [name, raw] of Object.entries(values)) {
      if (name === 'service_area_id') continue;
      const value = raw.trim() || null;
      if (!asset || value !== asset[name]) body[name] = value;
    }
    if (!Object.keys(body).length) return setFailure('Make a change before saving.');
    setPending(true);
    setFailure('');
    try {
      if (asset) await api.patch('/assets/' + asset.asset_id, { ...body, revision: asset.revision });
      else await api.post('/assets', body);
      onSaved(asset ? 'Asset updated.' : 'Asset registered.');
    } catch (error) {
      const status = error.response?.status;
      if (status === 409) setFailure('Asset tag already exists or the record changed. Check the tag or reopen the asset.');
      else if (status === 400) setFailure('Check the asset details and infrastructure selection.');
      else setFailure('Unable to confirm the save. Refresh the directory before retrying.');
    } finally { setPending(false); }
  }

  return (
    <form noValidate onSubmit={submit}>
      <div role="tablist" aria-label="Registration sections" onKeyDown={navigate}>
        {tabs.map(({ title, icon }, index) => (
          <button key={title} type="button" role="tab" id={'asset-tab-' + index}
            aria-controls={'asset-panel-' + index} aria-selected={active === index}
            tabIndex={active === index ? 0 : -1} onClick={() => selectTab(index)}>
            <Icon name={icon} />{title}
          </button>
        ))}
      </div>
      {tabs.map(({ fields, title }, index) => (
        <div role="tabpanel" key={title} id={'asset-panel-' + index} hidden={active !== index}
          aria-labelledby={'asset-tab-' + index} className="asset-panel">
          {fields.map(field => (
            <Field key={field.name} field={field} value={values[field.name]} error={errors[field.name]}
              options={options[field.name]} onChange={change} />
          ))}
          {!index && <>
            <div className="asset-field">
              <label htmlFor="asset-status">Asset Status</label>
              <div className="asset-control">
                <Icon name="info" />
                <select id="asset-status" name="asset_status" value={values.asset_status} onChange={change}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                  <option value="under_maintenance">Under Maintenance</option>
                </select>
              </div>
            </div>
            <p id="asset-lookups">Select a service area to choose a zone and optional feeder.</p>
          </>}
        </div>
      ))}
      {failure && <p role="alert">{failure}</p>}
      {pending && <p role="status">Saving asset...</p>}
      <footer>
        {active === 1 && <button type="button" className="asset-back" onClick={() => selectTab(0)}>
          <Icon name="previous" />Back
        </button>}
        <button type="button" onClick={onClose}>Cancel</button>
        <button className="primary-action" type="submit" disabled={pending}>
          {active ? (asset ? 'Save changes' : 'Register Asset') : 'Continue'}<Icon name={active ? 'check' : 'arrow'} />
        </button>
      </footer>
    </form>
  );
}
