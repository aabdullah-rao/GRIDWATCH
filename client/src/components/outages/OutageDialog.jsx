import { useState, useEffect } from 'react';
import api from '../../services/api.js';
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
  const [pending, setPending] = useState(false);
  return (
    <OutageDialog {...props} title="Register Outage" onClose={pending ? event => event.preventDefault() : props.onClose}>
      <OutageForm onClose={props.onClose} onRegistered={props.onRegistered} pending={pending} setPending={setPending} />
    </OutageDialog>
  );
}

export function OutageDetailsDialog({ outage: { outage_id }, ...props }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const path = '/outages/' + outage_id;
    Promise.all([api.get(path, { signal }), api.get(path + '/status-history', { signal })])
      .then(([detail, history]) => {
        if (!signal.aborted) setResult({ outage: detail.data.data, events: history.data.data });
      })
      .catch(() => { if (!signal.aborted) setResult({ error: true }); });
    return () => controller.abort();
  }, [outage_id]);

  return (
    <OutageDialog {...props} title="View Outage">
      {!result ? <p role="status">Loading outage...</p> : result.error
        ? <p role="alert">Could not load this outage and its history.</p> : <>
      <dl>
        {Object.entries({ outage_id: 'Outage ID', ...columns }).map(([field, title]) => (
          <div key={field}>
            <dt>{title}</dt>
            <dd><OutageValue field={field} value={result.outage[field]} /></dd>
          </div>
        ))}
      </dl>
      <section className="outage-history">
        <h3>Status history</h3>
        {result.events.length ? <ol>
          {result.events.map(({ from_status, to_status, acted_at }, index) => (
            <li key={acted_at + ':' + index}>
              {from_status && from_status + ' to '}{to_status}
              <OutageValue field="created_at" value={acted_at} />
            </li>
          ))}
        </ol> : <p>No status changes recorded.</p>}
      </section>
      </>}
    </OutageDialog>
  );
}
