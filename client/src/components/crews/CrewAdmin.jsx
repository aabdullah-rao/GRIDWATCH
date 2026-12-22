import { useEffect, useState } from 'react';
import api from '../../services/api.js';
import Modal from '../Modal.jsx';

function Editor({ info, save }) {
  const {crew,areas=[]} = info;
  return <form onSubmit={event=>save(event,crew?'patch':'post','')}>
    <h3>{crew?'Edit crew':'New crew'}</h3>
    <label>Crew code<input name="crew_code" required maxLength={40} defaultValue={crew?.crew_code} /></label>
    <label>Crew name<input name="crew_name" required maxLength={100} defaultValue={crew?.crew_name} /></label>
    <label>Home service area<select name="home_service_area_id" required defaultValue={crew?.home_service_area_id ?? ''}>
      <option value="">{areas.length?'Choose an area':'An active service area is required'}</option>
      {areas.map(a=><option key={a.service_area_id} value={a.service_area_id}>{a.area_name}</option>)}
    </select></label>
    <button className="primary-action">{crew?'Save crew':'Create crew'}</button>
  </form>;
}

function Memberships({ info, save }) {
  const {members,technicians,today,yesterday,actions} = info;
  return <>
    <form onSubmit={event=>save(event,'post','/members')}>
      <h3>Add a technician</h3>
      <label>Technician<select name="technician_id" required>
        <option value="">Choose a Field Technician</option>
        {technicians.map(t=><option key={t.user_id} value={t.user_id}>
          {t.full_name} ({t.employee_no || '#'+t.user_id})
        </option>)}
      </select></label>
      <label>First day<input type="date" name="valid_from" required min={today} defaultValue={today} /></label>
      <label>Last day (optional)<input type="date" name="valid_to" min={today} /></label>
      <p>Dates are inclusive in Pakistan time. A missing technician profile will be created automatically.</p>
      <button className="primary-action">Add member</button>
    </form>
    <h3>Current and upcoming memberships</h3>
    {!members.length && <p>No current or upcoming memberships.</p>}
    {members.map(member=>{
      const min = member.valid_from>yesterday ? member.valid_from : yesterday;
      return <form key={member.crew_membership_id}
        onSubmit={event=>save(event,'patch','/members/'+member.crew_membership_id)}>
        <strong>{member.full_name}{member.is_crew_leader?' (leader)':''}</strong>
        <p>From {member.valid_from} to {member.valid_to || 'ongoing'}</p>
        {(!member.is_crew_leader || actions.includes('assign_leader')) && member.valid_to!==min &&
          <><label>Last day<input type="date" name="valid_to" required min={min}
            max={member.valid_to ?? undefined} defaultValue={min} /></label>
            <button>End membership</button></>}
      </form>;
    })}
  </>;
}

function Leadership({ info, save }) {
  const current = info.members.filter(m=>m.valid_from<=info.today);
  const leader = current.find(m=>m.is_crew_leader);
  return <form onSubmit={event=>save(event,'post','/leader')}>
    <h3>Crew leadership</h3>
    <p>{leader ? 'Current leader: '+leader.full_name : 'No current leader.'} Changes take effect today.</p>
    <label>New leader<select name="membership_id" required>
      <option value="">Choose an eligible member</option>
      {current.filter(m=>m.eligible && !m.is_crew_leader).map(m=>
        <option key={m.crew_membership_id} value={m.crew_membership_id}>{m.full_name} (#{m.crew_membership_id})</option>)}
    </select></label>
    <button className="primary-action">{leader?'Replace leader':'Appoint leader'}</button>
  </form>;
}

const labels = {update:'Edit',manage_members:'Members',assign_leader:'Leadership',deactivate:'Deactivate'};

export default function CrewAdmin({ id, trigger, onClose, onSaved }) {
  const [info,setInfo] = useState(null);
  const [mode,setMode] = useState('');
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  useEffect(()=>{
    const controller = new AbortController();
    const {signal} = controller;
    api.get('/crews/admin-options',{params:id?{crew_id:id}:{},signal}).then(({data})=>{
      if (signal.aborted) return;
      setInfo(data.data);
      setMode(id ? Object.keys(labels).find(key=>data.data.actions.includes(key)) : 'create');
    }).catch(()=>{ if (!signal.aborted) setError('Could not load crew administration.'); });
    return ()=>controller.abort();
  },[id]);

  async function save(event,method,suffix) {
    event.preventDefault();
    if (pending) return;
    const data = Object.fromEntries(new FormData(event.currentTarget));
    if (data.valid_to==='') data.valid_to=null;
    setPending(true);
    setError('');
    try {
      const response = await api.request({url:'/crews'+(id?'/'+id:'')+suffix,method,data,
        headers:id ? {'If-Match':'"'+info.crew.revision+'"'} : {}});
      onSaved(response.data.message);
    } catch (e) {
      const messages = {400:'Check the form values and dates.',403:'Access denied.',404:'Crew or membership unavailable.',
        409:'Check for a duplicate code, overlapping dates, ineligible staff or open work. Reopen the crew to refresh.'};
      setError(messages[e.response?.status] ?? 'Could not confirm changes. Refresh before retrying.');
    } finally {setPending(false);}
  }

  return <Modal trigger={trigger} onClose={pending?e=>e.preventDefault():onClose}
    className="crew-dialog crew-admin theme-surface" aria-labelledby="admin-heading">
    <div className="crew-heading"><h2 id="admin-heading">{info?.crew?.crew_name ?? 'Crew administration'}</h2>
      <button disabled={pending} onClick={onClose}>Close</button></div>
    {error && <p role="alert">{error}</p>}
    {!info && !error && <p role="status">Loading...</p>}
    {info && <fieldset disabled={pending}>
      {id && <div className="crew-tools">{Object.keys(labels).filter(key=>info.actions.includes(key)).map(key=>
        <button key={key} aria-pressed={mode===key} onClick={()=>{setMode(key);setError('');}}>{labels[key]}</button>)}</div>}
      {['update','create'].includes(mode) && <Editor info={info} save={save} />}
      {mode==='manage_members' && <Memberships info={info} save={save} />}
      {mode==='assign_leader' && <Leadership info={info} save={save} />}
      {mode==='deactivate' && <form onSubmit={event=>save(event,'post','/deactivate')}>
        <h3>Deactivate crew</h3>
        <p>This ends open memberships today. Crews with open work or future memberships cannot be deactivated.</p>
        <label><input type="checkbox" required /> Confirm deactivation</label>
        <button>Deactivate crew</button>
      </form>}
    </fieldset>}
  </Modal>;
}
