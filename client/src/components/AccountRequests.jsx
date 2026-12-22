import { useEffect, useState } from 'react';
import api from '../services/api.js';
import { employeeRoles } from '../auth/employeeRoles.js';
import './account-requests.css';

const path = '/registration/requests';

export default function AccountRequests() {
  const [query,setQuery] = useState({status:'Pending',page:1});
  const [result,setResult] = useState(null);
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  const [invitation,setInvitation] = useState(null);
  const data = result?.query===query ? result : null;
  useEffect(()=>{
    const controller = new AbortController();
    const {signal} = controller;
    api.get(path,{params:query,signal}).then(({data})=>{
      if (signal.aborted) return;
      if (query.page>1 && !data.data.requests.length) setQuery({...query,page:query.page-1});
      else setResult({...data.data,query});
    }).catch(()=>{ if (!signal.aborted) setResult({query,failed:true}); });
    return ()=>controller.abort();
  },[query]);

  async function decide(row,action,role) {
    if (pending || invitation) return;
    setPending(true);
    setError('');
    try {
      const {data} = await api.post(path+'/'+row.request_id+'/'+action,role?{role_name:role}:{});
      if (action==='approve') setInvitation({...data.data,email:row.email,role});
      setQuery({...query});
    } catch (e) {
      setError(e.response?.status===409?'Request changed or account already exists. Refresh the list.':
        'Could not confirm the decision. Refresh before retrying. Revoke any invitation whose code was lost.');
    } finally {setPending(false);}
  }

  return <details className="account-requests">
    <summary>Account Requests</summary>
    {invitation && <section className="invitation" aria-label="Private invitation">
      <h3>Private invitation</h3>
      <p>Verify the employee independently. Deliver this code only to {invitation.email} for the {invitation.role} role.</p>
      <p>Expires {new Date(invitation.expires_at).toLocaleString()}. This code cannot be retrieved again.</p>
      <label>One-time code<input readOnly autoComplete="off" value={invitation.token} onFocus={e=>e.target.select()} /></label>
      <button type="button" onClick={()=>setInvitation(null)}>Dismiss code</button>
    </section>}
    <fieldset disabled={pending || !!invitation}>
      <div className="request-tools">
        <label>Request status<select value={query.status} onChange={e=>setQuery({status:e.target.value,page:1})}>
          {['Pending','Approved','Rejected','Revoked','Expired','Completed'].map(s=><option key={s}>{s}</option>)}
        </select></label>
        <button onClick={()=>{setError('');setQuery({...query});}}>Refresh requests</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!data ? <p role="status">Loading requests...</p> : data.failed ? <p role="alert">Unable to load requests.</p> : <>
        {!data.requests.length && <p>No matching requests.</p>}
        {data.requests.map(row=><article key={row.request_id}>
          <div><strong>{row.full_name}</strong><p>{row.email}</p>
            <p>Requested {row.requested_role} on {new Date(row.created_at).toLocaleString()}</p>
            {row.approved_role && <p>Approved role: {row.approved_role}</p>}
          </div>
          {query.status==='Pending' && <form onSubmit={e=>{
            e.preventDefault();
            void decide(row,'approve',e.currentTarget.elements.role_name.value);
          }}>
            <label>Confirm role<select required name="role_name" defaultValue="">
              <option value="">Choose a role</option>
              {employeeRoles.map(r=><option key={r}>{r}</option>)}
            </select></label>
            <button type="submit">Approve</button>
            <button type="button" onClick={()=>decide(row,'reject')}>Reject</button>
          </form>}
          {query.status==='Approved' && <button onClick={()=>decide(row,'revoke')}>Revoke invitation</button>}
        </article>)}
        <div className="request-tools">
          <button disabled={query.page===1} onClick={()=>setQuery({...query,page:query.page-1})}>Previous requests</button>
          <span>Page {query.page}</span>
          <button disabled={!data.hasMore} onClick={()=>setQuery({...query,page:query.page+1})}>Next requests</button>
        </div>
      </>}
    </fieldset>
  </details>;
}
