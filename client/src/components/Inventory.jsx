import { useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext.js';
import api from '../services/api.js';
import '../styles/inventory.css';

function Stock({ target }) {
  const { user } = useAuth();
  const [query, setQuery] = useState({ page: 1 });
  const [response, setResponse] = useState(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const current = response?.query === query ? response : null;
  const data = current?.data;
  const managing = !target;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api.get('/inventory', { params: { ...JSON.parse(target), ...query }, signal }).then(result => {
      if (!signal.aborted) setResponse({ query, data: result.data.data });
    }).catch(error => {
      if (!signal.aborted) setResponse({ query, error: error.response?.status === 403
        ? 'Check your assigned area, work access and any required permit.'
        : 'Could not load stock. Check the work status and try again.' });
    });
    return () => controller.abort();
  }, [target, query]);

  async function submit(event, action) {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    try {
      const item = data.items.find(row => row.item_id === fields.item_id);
      const body = action === 'register' ? fields : {
        item_id: item.item_id, quantity: Number(fields.quantity), version: item.version,
        reference: crypto.randomUUID(), ...(managing ? {} : { target: JSON.parse(target) }),
      };
      await api.post('/inventory/' + action, body);
      setNotice(action === 'register' ? 'Material registered.' : 'Stock movement recorded.');
    } catch (error) {
      setNotice(({ 400: 'Check the material fields and quantity.', 403: 'Access denied. Check your scope and permit.',
        409: 'Duplicate, insufficient stock or changed record. Review history before retrying.',
      })[error.response?.status] ?? 'Unable to confirm. Check history before retrying.');
    } finally {
      setBusy(false);
      setQuery({ page: 1 });
    }
  }

  const label = item => data.areas.find(a => a.service_area_id === item.service_area_id)?.area_name;
  return <div className="stock-panel">
    {notice && <p role="status">{notice}</p>}
    {current?.error && <p role="alert">{current.error}</p>}
    {!current && <p role="status">Loading stock...</p>}
    {data && <>
      {managing && user.permissions.includes('inventory.register') &&
        <form onSubmit={event => submit(event, 'register')}>
          <label>Stock area<select name="service_area_id" required>
            {data.areas.map(a => <option value={a.service_area_id} key={a.service_area_id}>{a.area_name}</option>)}
          </select></label>
          <label>Material code<input name="code" maxLength={40} required /></label>
          <label>Material name<input name="name" maxLength={120} required /></label>
          <label>Unit<input name="unit" maxLength={24} required /></label>
          <button className="primary-action" disabled={busy}>Register material</button>
        </form>}
      <h4>Available stock</h4>
      {!data.items.length ? <p>No materials in scope.</p> : <ul>{data.items.map(i =>
        <li key={i.item_id}>{label(i)} / {i.code} {i.name} &middot; {i.balance} {i.unit}</li>)}</ul>}
      {!!data.items.length && user.permissions.includes(managing ? 'inventory.replenish' : 'inventory.consume') &&
        <form onSubmit={event => submit(event, managing ? 'replenish' : 'consume')}>
          <label>Material<select required name="item_id" defaultValue="">
            <option value="">Select material</option>
            {data.items.map(i => <option key={i.item_id} value={i.item_id} disabled={!managing && !i.balance}>
              {label(i)} / {i.code} {i.name} ({i.balance} {i.unit})
            </option>)}
          </select></label>
          <label>Quantity<input name="quantity" type="number" min="1" max="2147483647" step="1" required /></label>
          <button className="primary-action" disabled={busy}>{managing ? 'Replenish stock' : 'Record consumption'}</button>
        </form>}
      <h4>Movement history</h4>
      {!data.history.length && <p>No movements recorded.</p>}
      {data.history.map(row => <p key={row.transaction_id}>
        {new Date(row.occurred_at).toLocaleString()} &middot; {label(row)} / {row.code}
        {' '}{row.kind === 'consume' ? '-' : '+'}{row.quantity} {row.unit}
        {managing && <> &middot; Balance {row.balance_after} &middot; Employee #{row.actor_id}</>}
        <br /><small>{row.reference}</small>
      </p>)}
      <button type="button" disabled={busy || query.page === 1} onClick={() => setQuery({ page: query.page - 1 })}>Previous movements</button>
      <button type="button" disabled={busy || !data.more} onClick={() => setQuery({ page: query.page + 1 })}>Next movements</button>
    </>}
    <button type="button" disabled={busy} onClick={() => setQuery({ page: 1 })}>Refresh stock</button>
  </div>;
}

export default function Inventory({ target = null }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  if (!user.permissions.includes('inventory.read')) return null;
  const key = target ? JSON.stringify(target) : null;
  return <details className="account-requests" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{target ? 'Materials used' : 'Inventory'}</summary>
    {open && <Stock key={key} target={key} />}
  </details>;
}
