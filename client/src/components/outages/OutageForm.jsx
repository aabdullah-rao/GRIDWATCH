import api from '../../services/api.js';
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

export default function OutageForm({ onClose, onRegistered, pending, setPending }) {
  const [active, setActive] = useState(0);
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState('');

  function switchTab(event) {
    const target = { ArrowRight: 1 - active, ArrowLeft: 1 - active, Home: 0, End: 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    setActive(target);
    event.currentTarget.children[target].focus();
  }

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const { data, errors: issues } = prepareRegistration(form);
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
    setFailure('');
    setPending(true);
    try {
      const response = await api.post('/outages', data);
      onRegistered(response.data.data);
    } catch (error) {
      setFailure(error.response?.status === 400 ? error.response.data.message
        : error.response?.status === 403 ? 'Registration permission denied.'
          : 'Registration could not be confirmed. Check your directory before retrying.');
    } finally {
      setPending(false);
    }
  }

  function change(event) {
    const { name } = event.target;
    setFailure('');
    setErrors(current => current[name] ? { ...current, [name]: undefined } : current);
  }

  return (
    <form inert={pending} noValidate onSubmit={submit} onChange={change}>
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
      {failure && <p role="alert">{failure}</p>}
      {pending && <p role="status">Registering outage...</p>}
      <footer>
        <button type="button" onClick={onClose}>Cancel</button>
        <button className="primary-action" type="submit" disabled={pending}><Icon name="plus" />Register Outage</button>
      </footer>
    </form>
  );
}
