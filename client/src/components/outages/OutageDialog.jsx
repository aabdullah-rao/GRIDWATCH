import { useLayoutEffect, useRef } from 'react';
import Icon from '../Icon.jsx';
import OutageForm from './OutageForm.jsx';
import { columns } from './outage.js';
import { OutageValue } from './OutageTable.jsx';

function OutageDialog({ title, children, trigger, onClose }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    dialog.querySelector('[aria-selected="true"]')?.focus();
    return () => {
      dialog.close();
      trigger.focus();
    };
  }, [trigger]);

  function handleKey(event) {
    if (event.key === 'Escape') event.stopPropagation();
    if (event.key !== 'Tab') return;
    const controls = [...ref.current.querySelectorAll('button, input, select, textarea')]
      .filter(node => node.tabIndex >= 0 && !node.disabled && node.getClientRects().length);
    const first = controls[0];
    const last = controls.at(-1);
    if (event.target === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  return (
    <dialog ref={ref} className="outage-dialog theme-surface" aria-labelledby="outage-dialog-title"
      onKeyDown={handleKey} onCancel={onClose}>
      <div className="outage-title">
        <Icon name="Outages" />
        <h2 id="outage-dialog-title">{title}</h2>
        <button type="button" aria-label="Close dialog" onClick={onClose}><Icon name="close" /></button>
      </div>
      {children}
    </dialog>
  );
}

export function OutageRegistrationDialog(props) {
  return (
    <OutageDialog {...props} title="Register Outage">
      <OutageForm onClose={props.onClose} />
    </OutageDialog>
  );
}

export function OutageDetailsDialog({ outage, ...props }) {
  return (
    <OutageDialog {...props} title="View Outage">
      <dl>
        {Object.entries({ outage_id: 'Outage ID', ...columns }).map(([field, title]) => (
          <div key={field}>
            <dt>{title}</dt>
            <dd><OutageValue field={field} value={outage[field]} /></dd>
          </div>
        ))}
      </dl>
    </OutageDialog>
  );
}
