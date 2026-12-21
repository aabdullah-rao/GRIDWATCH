import { useLayoutEffect, useRef } from 'react';
import Icon from '../Icon.jsx';
import ServiceAreaForm from './ServiceAreaForm.jsx';
import { StatusBadge } from './ServiceAreaTable.jsx';

function AreaDetails({ area }) {
  return (
    <dl className="area-details">
      <dt>Area Code</dt><dd>{area.area_code}</dd>
      <dt>Area Name</dt><dd>{area.area_name}</dd>
      <dt>Description</dt><dd>{area.description || 'No description'}</dd>
      <dt>Status</dt><dd><StatusBadge active={area.is_active} /></dd>
      <dt>Created</dt><dd>{new Date(area.created_at).toLocaleString()}</dd>
      <dt>Updated</dt><dd>{new Date(area.updated_at).toLocaleString()}</dd>
    </dl>
  );
}

export default function ServiceAreaDialog({ mode, area, trigger, canArchive, onClose, onSaved }) {
  const ref = useRef(null);
  const title = { add: 'Add Service Area', edit: 'Edit Service Area', view: 'Service Area Details' };

  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    dialog.querySelector('input')?.focus();
    return () => {
      dialog.close();
      trigger.focus();
    };
  }, [trigger]);

  function handleKey(event) {
    if (event.key === 'Escape') event.stopPropagation();
    if (event.key !== 'Tab') return;
    const controls = ref.current.querySelectorAll('button, input, textarea');
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.target === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  return (
    <dialog ref={ref} className="area-dialog" aria-labelledby="area-dialog-title"
      onKeyDown={handleKey} onCancel={onClose}>
      <div className="area-dialog__header">
        <h2 id="area-dialog-title"><Icon name="Service Areas" />{title[mode]}</h2>
        <button type="button" aria-label="Close dialog" onClick={onClose}><Icon name="close" /></button>
      </div>
      {mode === 'view' ? <AreaDetails area={area} /> :
        <ServiceAreaForm area={area} canArchive={canArchive} onCancel={onClose} onSaved={onSaved} />}
    </dialog>
  );
}
