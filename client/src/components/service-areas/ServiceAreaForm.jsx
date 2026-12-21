import { useState } from 'react';
import api from '../../services/api.js';

const fields = [
  { name: 'area_code', label: 'Area Code', limit: 30 },
  { name: 'area_name', label: 'Area Name', limit: 120 },
];

function saveError(error, active) {
  switch (error.response?.status) {
    case 400: return 'Check the service area details and try again.';
    case 403: return 'You do not have permission to make this change.';
    case 404: return 'This service area no longer exists. Refresh the directory.';
    case 409: return active === false
      ? 'This area still has active zones, so it cannot be deactivated.'
      : 'That service area code is already in use.';
    default: return 'The service area could not be saved. Please try again.';
  }
}

export default function ServiceAreaForm({ area, canArchive, onCancel, onSaved }) {
  const [values, setValues] = useState({
    area_code: area?.area_code ?? '',
    area_name: area?.area_name ?? '',
    description: area?.description ?? '',
    is_active: area?.is_active ?? true,
  });
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [saveMessage, setSaveMessage] = useState(null);

  // The server counts Unicode code points after trimming, unlike HTML maxlength.
  const errors = {};
  for (const { name, label, limit } of fields) {
    const text = values[name].trim();
    if (!text) errors[name] = `Enter an ${label.toLowerCase()}.`;
    else if ([...text].length > limit) errors[name] = `Use at most ${limit} characters.`;
  }

  function change({ target }) {
    const value = target.type === 'checkbox' ? target.checked : target.value.replaceAll('\0', '');
    setValues({ ...values, [target.name]: value });
    setSaveMessage(null);
  }

  async function submit(event) {
    event.preventDefault();
    setSubmitted(true);
    const invalid = Object.keys(errors)[0];
    if (invalid) event.currentTarget.elements[invalid].focus();
    if (invalid) return;

    const next = {};
    const areaCode = values.area_code.trim();
    const areaName = values.area_name.trim();
    const description = values.description.trim();
    if (!area || areaCode !== area.area_code) next.area_code = areaCode;
    if (!area || areaName !== area.area_name) next.area_name = areaName;
    if (!area || description !== (area.description ?? '')) next.description = description || null;
    if (!area && canArchive) next.is_active = values.is_active;
    if (area && canArchive && values.is_active !== area.is_active) next.is_active = values.is_active;
    if (area && !Object.keys(next).length) {
      setSaveMessage('There are no changes to save.');
      return;
    }

    setPending(true);
    setSaveMessage(null);
    try {
      const response = area
        ? await api.patch('/service-areas/' + encodeURIComponent(area.service_area_id), next)
        : await api.post('/service-areas', next);
      if (response.data?.success !== true) throw new Error('Invalid service area response.');
    } catch (error) {
      setSaveMessage(saveError(error, next.is_active));
      setPending(false);
      return;
    }
    onSaved();
  }

  return (
    <form className="area-form" noValidate onSubmit={submit} aria-busy={pending}>
      {fields.map(({ name, label, limit }) => {
        const length = [...values[name].trim()].length;
        const error = (submitted || length > limit) && errors[name];
        return (
          <div key={name}>
            <div className="area-form__label">
              <label htmlFor={name}>{label} <span aria-hidden="true">*</span></label>
              <small id={name + '-count'}>{length} / {limit}</small>
            </div>
            <input id={name} name={name} required maxLength={limit} value={values[name]} onChange={change}
              disabled={pending}
              aria-invalid={!!error} aria-describedby={error ? name + '-error' : name + '-count'} />
            {error && <p role="alert" id={name + '-error'}>{error}</p>}
          </div>
        );
      })}
      <div>
        <label htmlFor="description">Description <small>(optional)</small></label>
        <textarea id="description" name="description" rows={3} value={values.description} onChange={change}
          disabled={pending} />
      </div>
      <label className="area-form__status">
        Active Status
        <input className="theme-gradient" type="checkbox" role="switch" name="is_active"
          checked={values.is_active} onChange={change} disabled={pending || !canArchive} />
      </label>
      <div role={saveMessage ? 'alert' : 'status'}>
        {pending ? 'Saving service area...' : saveMessage}
      </div>
      <div className="area-form__footer">
        <button type="button" onClick={onCancel} disabled={pending}>Cancel</button>
        <button className="primary-action" type="submit" disabled={pending}>Save Service Area</button>
      </div>
    </form>
  );
}
