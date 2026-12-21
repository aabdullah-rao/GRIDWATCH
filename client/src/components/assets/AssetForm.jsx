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

export default function AssetForm({ lookups, onClose }) {
  const [active, setActive] = useState(0);
  const [values, setValues] = useState({});
  const [errors, setErrors] = useState({});
  const [pending, setPending] = useState(false);
  const options = choices(lookups, values);

  function change({ target: { name, value } }) {
    setValues(current => changeSelection(current, name, value));
    setErrors(current => ({ ...current, [name]: undefined,
      ...(name === 'service_area_id' && { zone_id: undefined }) }));
    setPending(false);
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

  function submit(event) {
    event.preventDefault();
    if (active === 0) return selectTab(1);
    const form = event.currentTarget;
    const issues = validateAsset(values, options, form.elements.installation_date.validity.badInput);
    const first = Object.keys(issues)[0];
    // Reveal the correct panel before focusing a previously hidden control.
    flushSync(() => {
      setErrors(issues);
      setPending(true);
      if (first) setActive(information.some(field => field.name === first) ? 0 : 1);
    });
    if (first) form.elements.namedItem(first).focus();
    else form.querySelector('[role="status"]').focus();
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
          {!index && <p id="asset-lookups">{lookups.types && lookups.areas && lookups.zones && lookups.feeders
            ? 'Select a service area to choose a zone and optional feeder.'
            : 'Asset types, service areas, zones and feeders are unavailable until lookups are connected. You can still review both tabs.'}</p>}
        </div>
      ))}
      <p role="status" tabIndex={-1}>{pending && 'Asset registration is unavailable until backend integration is complete. Your information has not been saved.'}</p>
      <footer>
        {active === 1 && <button type="button" className="asset-back" onClick={() => selectTab(0)}>
          <Icon name="previous" />Back
        </button>}
        <button type="button" onClick={onClose}>Cancel</button>
        <button className="primary-action" type="submit">
          {active ? 'Register Asset' : 'Continue'}<Icon name={active ? 'check' : 'arrow'} />
        </button>
      </footer>
    </form>
  );
}
