import { useState } from 'react';

const fields = [
  { name: 'area_code', label: 'Area Code', limit: 30 },
  { name: 'area_name', label: 'Area Name', limit: 120 },
];

export default function ServiceAreaForm({ area, onCancel }) {
  const [values, setValues] = useState({
    area_code: area?.area_code ?? '',
    area_name: area?.area_name ?? '',
    description: area?.description ?? '',
    is_active: area?.is_active ?? true,
  });
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);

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
    setPending(false);
  }

  function submit(event) {
    event.preventDefault();
    setSubmitted(true);
    setValues({
      ...values,
      area_code: values.area_code.trim(),
      area_name: values.area_name.trim(),
      description: values.description.trim(),
    });
    const invalid = Object.keys(errors)[0];
    if (invalid) event.currentTarget.elements[invalid].focus();
    else setPending(true);
  }

  return (
    <form className="area-form" noValidate onSubmit={submit}>
      {fields.map(({ name, label, limit }) => {
        const length = [...values[name].trim()].length;
        const error = (submitted || length > limit) && errors[name];
        return (
          <div key={name}>
            <div className="area-form__label">
              <label htmlFor={name}>{label} <span aria-hidden="true">*</span></label>
              <small id={name + '-count'}>{length} / {limit}</small>
            </div>
            <input id={name} name={name} required value={values[name]} onChange={change}
              aria-invalid={!!error} aria-describedby={error ? name + '-error' : name + '-count'} />
            {error && <p role="alert" id={name + '-error'}>{error}</p>}
          </div>
        );
      })}
      <div>
        <label htmlFor="description">Description <small>(optional)</small></label>
        <textarea id="description" name="description" rows={3} value={values.description} onChange={change} />
      </div>
      <label className="area-form__status">
        Active Status
        <input className="theme-gradient" type="checkbox" role="switch" name="is_active" checked={values.is_active} onChange={change} />
      </label>
      <div role="status">
        {pending && 'Saving is unavailable until backend integration is complete. Your changes have not been saved.'}
      </div>
      <div className="area-form__footer">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button className="primary-action" type="submit">Save Service Area</button>
      </div>
    </form>
  );
}
