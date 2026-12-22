import { useState } from 'react';

function local(value) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export default function Schedule({ order, choices, save, onError, finding, plan }) {
  const [assetId, setAssetId] = useState(order?.asset_id ?? plan?.asset_id ?? finding?.asset_id ?? '');
  const area = choices.assets.find(a => a.asset_id === assetId)?.service_area_id;
  const crews = choices.crews.filter(c => c.home_service_area_id === area);

  function submit(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    for (const key of ['scheduled_start','scheduled_end']) {
      const value = data[key];
      const date = new Date(value);
      if (!Number.isFinite(date.getTime()) || local(date) !== value) return onError('Enter valid local times.');
      data[key] = date.toISOString();
    }
    if (data.scheduled_start >= data.scheduled_end || Date.parse(data.scheduled_end) <= Date.now()) {
      return onError('End time must be in the future and after the start.');
    }
    if (!order && !plan) data.permit_required = data.permit_required === 'yes';
    save('', data);
  }

  return <form className="order-grid" onSubmit={submit}>
    {!order && !plan && <>
      <label>Title<input name="title" maxLength={160} defaultValue={finding?.title} required /></label>
      {finding ? <input type="hidden" name="asset_id" value={assetId} /> : <label>Asset<select name="asset_id" required value={assetId} onChange={event => setAssetId(event.target.value)}>
        <option value="">Choose an asset</option>
        {choices.assets.map(a => <option key={a.asset_id} value={a.asset_id}>
          {a.asset_tag} - {a.asset_name} ({a.area_name})
        </option>)}
      </select></label>}
      <label className="order-wide">Instructions<textarea rows={3} defaultValue={finding?.note} name="instructions" maxLength={4000} required /></label>
      <label className="order-wide">Safety permit<select name="permit_required" required>
        <option value="">Confirm permit requirements</option>
        <option value="yes">Required - approval needed before execution</option>
        <option value="no">I confirm this work requires no permit</option>
      </select></label>
    </>}
    <label>Crew<select key={area} name="crew_id" defaultValue={order?.crew_id ?? ''} required>
      <option value="">{!area ? 'Choose an asset first' : crews.length ? 'Choose a crew' : 'No active crew in this area'}</option>
      {crews.map(c => <option value={c.crew_id} key={c.crew_id}>{c.crew_name}</option>)}
    </select></label>
    {!plan && <label>Priority<select name="priority" defaultValue={order?.priority ?? 'medium'}>
      {['low','medium','high','critical'].map(p => <option key={p}>{p}</option>)}
    </select></label>}
    <label>Start (local time)<input name="scheduled_start" type="datetime-local" required
      defaultValue={local(order?.scheduled_start)} /></label>
    <label>End (local time)<input name="scheduled_end" type="datetime-local" required
      defaultValue={local(order?.scheduled_end)} /></label>
    <button className="primary-action order-wide" type="submit">{order ? 'Save schedule' : 'Schedule work'}</button>
  </form>;
}
