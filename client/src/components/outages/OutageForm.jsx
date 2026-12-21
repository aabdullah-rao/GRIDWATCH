import { useState } from 'react';
import { flushSync } from 'react-dom';
import Icon from '../Icon.jsx';
import { fields, customerFields, label, prepareRegistration } from './outage.js';

const tabs = [
  { title: 'Outage Information', icon: 'info', fields },
  { title: 'Customer Information (Optional)', icon: 'person', fields: customerFields },
];

function Field({ field, error }) {
  const { name, title, type, options, placeholder, limit } = field;
  const required = !!options || type === 'textarea';
  const id = 'outage-' + name;
  const props = { id, name, required, 'aria-invalid': !!error,
    'aria-describedby': error ? id + '-error' : undefined };
  return (
    <div className={'outage-field outage-field--' + name}>
      <label htmlFor={id}>{title}{required && <span aria-hidden="true"> *</span>}</label>
      {options ? (
        <select {...props}>
          <option value="">{placeholder}</option>
          {options.map(value => <option key={value} value={value}>{label(value)}</option>)}
        </select>
      ) : type === 'textarea' ? (
        <textarea {...props} rows={4} placeholder="Enter outage details (e.g., cause, affected area, initial report)..." />
      ) : (
        <input {...props} type={type} placeholder={limit ? 'Up to ' + limit + ' characters' : undefined} />
      )}
      {error && <p id={id + '-error'} role="alert">{error}</p>}
    </div>
  );
}

export default function OutageForm({ onClose }) {
  const [active, setActive] = useState(0);
  const [errors, setErrors] = useState({});
  const [pending, setPending] = useState(false);

  function switchTab(event) {
    const target = { ArrowRight: 1 - active, ArrowLeft: 1 - active, Home: 0, End: 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    setActive(target);
    event.currentTarget.children[target].focus();
  }

  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const { errors: issues } = prepareRegistration(form);
    const first = Object.keys(issues)[0];
    if (first) {
      // Reveal the invalid control before moving focus across panels.
      flushSync(() => {
        setErrors(issues);
        setActive(tabs.findIndex(tab => tab.fields.some(field => field.name === first)));
      });
      form.elements.namedItem(first).focus();
      return;
    }
    setErrors({});
    setPending(true);
  }

  function change(event) {
    const { name } = event.target;
    setPending(false);
    setErrors(current => current[name] ? { ...current, [name]: undefined } : current);
  }

  return (
    <form noValidate onSubmit={submit} onChange={change}>
      <div role="tablist" aria-label="Registration sections" onKeyDown={switchTab}>
        {tabs.map(({ title, icon }, index) => (
          <button key={title} type="button" role="tab" id={'tab-' + index} aria-controls={'panel-' + index}
            aria-selected={active === index} tabIndex={active === index ? 0 : -1} onClick={() => setActive(index)}>
            <Icon name={icon} />{title}
          </button>
        ))}
      </div>
      {tabs.map(({ fields: group }, index) => (
        <div key={index} role="tabpanel" id={'panel-' + index} aria-labelledby={'tab-' + index}
          hidden={active !== index}>
          {group.map(field => <Field key={field.name} field={field} error={errors[field.name]} />)}
        </div>
      ))}
      <p role="status">{pending && 'Outage registration is unavailable until backend integration is complete. Your information has not been saved.'}</p>
      <footer>
        <button type="button" onClick={onClose}>Cancel</button>
        <button className="primary-action" type="submit"><Icon name="plus" />Register Outage</button>
      </footer>
    </form>
  );
}
