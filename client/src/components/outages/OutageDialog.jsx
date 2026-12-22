import Sla from '../Sla.jsx';
import Restoration from './Restoration.jsx';
import FieldWork from './FieldWork.jsx';
import CrewAssignments from './CrewAssignments.jsx';
import OutageActions from './OutageActions.jsx';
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

export function OutageDetailsDialog({ outage: { outage_id }, user, onSaved, ...props }) {
  const [pending, setPending] = useState(false);
  const supervisor = user.role.role_name === 'Supervisor';
  const technician = user.role.role_name === 'Field Technician';
  const assignments = (technician || user.role.role_name === 'Dispatcher') && user.permissions.includes('assignments.read');
  const historyVisible = ['Consumer-Service Agent', 'Administrator'].includes(user.role.role_name);
  const workflowVisible = ['Consumer-Service Agent', 'Dispatcher'].includes(user.role.role_name);
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const path = '/outages/' + outage_id;
    Promise.all([api.get(path, { signal }),
      historyVisible ? api.get(path + '/status-history', { signal }) : null,
      assignments ? api.get(path + '/crew-assignments', { signal }) : null,
      assignments ? api.get(path + '/crew-assignments/history', { signal }) : null,
      workflowVisible ? api.get(path + '/workflow', { signal }) : null])
      .then(([detail, history, panel, events, options]) => {
        if (signal.aborted) return;
        const workflow = options?.data.data;
        const outage = { ...detail.data.data, ...(workflow || {}),
          current_status: panel?.data.data.current_status ?? detail.data.data.current_status };
        setResult({ outage, workflow, events: history?.data.data, panel: panel?.data.data, changes: events?.data.data });
      })
      .catch(() => { if (!signal.aborted) setResult({ error: true }); });
    return () => controller.abort();
  }, [outage_id, historyVisible, assignments, workflowVisible]);

  return (
    <OutageDialog {...props} title="View Outage" onClose={pending ? event => event.preventDefault() : props.onClose}>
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
      <Sla params={{ outage_id }} />
      {result.workflow && <OutageActions workflow={result.workflow} user={user} onSaved={onSaved}
        pending={pending} setPending={setPending} />}
      {result.panel && <CrewAssignments user={user} panel={result.panel} events={result.changes}
        pending={pending} setPending={setPending} onSaved={onSaved} />}
      {technician && user.permissions.includes('outages.diagnose') && result.panel?.attempts
        .filter(a => a.assignment_status === 'Accepted').map(attempt => (
          <FieldWork key={attempt.crew_assignment_id} user={user} attempt={attempt} outageId={outage_id}
            pending={pending} setPending={setPending} onSaved={onSaved} />
        ))}
      {(supervisor || (technician && user.permissions.includes('outages.submit_restoration'))) &&
        ['Repair In Progress', 'Pending Restoration Approval', 'Restored', 'Closed'].includes(result.outage.current_status) &&
        <Restoration user={user} outageId={outage_id} attempts={result.panel?.attempts}
          pending={pending} setPending={setPending} onSaved={onSaved} />}
      {historyVisible && <section className="outage-history">
        <h3>Status history</h3>
        {result.events.length ? <ol>
          {result.events.map(({ from_status, to_status, acted_at }, index) => (
            <li key={acted_at + ':' + index}>
              {from_status && from_status + ' to '}{to_status}
              <OutageValue field="created_at" value={acted_at} />
            </li>
          ))}
        </ol> : <p>No status changes recorded.</p>}
      </section>}
      </>}
    </OutageDialog>
  );
}
