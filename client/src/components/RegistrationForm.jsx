import { employeeRoles } from '../auth/employeeRoles.js';
import { useState } from 'react';
import api from '../services/api.js';

export default function RegistrationForm({ mode, switchMode }) {
  const signup = mode==='signup';
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    if (signup && ([...body.password].length<15 || new TextEncoder().encode(body.password).length>1024)) {
      setError('Use at least 15 characters and at most 1024 UTF-8 bytes.');
      return;
    }
    setPending(true);
    setError('');
    try {
      const {data} = await api.post('/registration/'+(signup?'complete':'requests'),body);
      form.reset();
      setNotice(data.message);
    } catch (e) {
      setError(e.response?.status===429 ? 'Too many attempts. Try again later.' :
        signup ? 'Could not register. Check your invitation, approved email, role and password.' :
          'Could not submit your request. Check the fields and try again.');
    } finally {setPending(false);}
  }

  return <form className="login-form employee-registration" onSubmit={submit}>
    <h1>{signup?'Sign Up':'Request an account'}</h1>
    {notice ? <p role="status">{notice}</p> : <>
      <p>{signup?'Use the private invitation provided by your Administrator.':'Your Administrator must approve your request before you can sign up.'}</p>
      {!signup && <><label htmlFor="request-name">Full name</label>
        <div className="login-field"><input id="request-name" name="full_name" required maxLength={120} autoComplete="name" /></div></>}
      <label htmlFor="request-email">{signup?'Approved email':'Employee email'}</label>
      <div className="login-field"><input id="request-email" type="email" name="email" required maxLength={254} autoComplete="email" /></div>
      <label htmlFor="request-role">{signup?'Approved role':'Requested role'}</label>
      <div className="login-field"><select id="request-role" name="role_name" required defaultValue="">
        <option value="">Choose an employee role</option>
        {employeeRoles.map(role=><option key={role}>{role}</option>)}
      </select></div>
      {signup && <>
        <label htmlFor="invitation">Invitation code</label>
        <div className="login-field"><input id="invitation" name="token" type="password" required autoComplete="off" /></div>
        <label htmlFor="new-password">Password (15 or more characters)</label>
        <div className="login-field"><input id="new-password" name="password" type="password" required autoComplete="new-password" /></div>
      </>}
      {error && <p role="alert">{error}</p>}
      <button className="primary-action" disabled={pending}>{pending?'Submitting...':signup?'Complete registration':'Submit request'}</button>
    </>}
    <div className="registration-links">
      <button type="button" disabled={pending} onClick={()=>switchMode('login')}>Sign In</button>
      {!signup && <button type="button" disabled={pending} onClick={()=>switchMode('signup')}>Sign Up with invitation</button>}
    </div>
  </form>;
}
