import Modal from '../Modal.jsx';
import Icon from '../Icon.jsx';
import OutageForm from './OutageForm.jsx';
import { columns } from './outage.js';
import { OutageValue } from './OutageTable.jsx';

function OutageDialog({ title, children, trigger, onClose }) {
  return (
    <Modal trigger={trigger} className="outage-dialog theme-surface" aria-labelledby="outage-dialog-title"
      onClose={onClose}>
      <div className="outage-title">
        <Icon name="Outages" />
        <h2 id="outage-dialog-title">{title}</h2>
        <button type="button" aria-label="Close dialog" onClick={onClose}><Icon name="close" /></button>
      </div>
      {children}
    </Modal>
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
