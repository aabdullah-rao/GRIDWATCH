import RegistrationForm from '../components/RegistrationForm.jsx';
import { employeeRoles } from '../auth/employeeRoles.js';
import { useState } from 'react';
import Brand from '../components/Brand.jsx';
import Icon from '../components/Icon.jsx';
import ThemeArtwork from '../components/ThemeArtwork.jsx';
import ThemeToggle from '../components/ThemeToggle.jsx';
import '../styles/login.css';
import { useAuth } from '../auth/AuthContext.js';

const roles = ['Administrator', ...employeeRoles];

function LoginForm({ switchMode }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [roleName, setRoleName] = useState('');
  const [visible, setVisible] = useState(false);
  const [errors, setErrors] = useState({});
  const { login, busy, error, clearError } = useAuth();
  const pending = busy === 'login';

  function handleSubmit(event) {
    event.preventDefault();
    if (pending) return;
    clearError();
    const fields = event.currentTarget.elements;
    const issues = {};
    if (!email.trim()) issues.email = 'Enter your email address.';
    else if (fields.email.validity.typeMismatch) issues.email = 'Enter a valid email address.';
    if (!password) issues.password = 'Enter your password.';
    if (!roleName) issues.role_name = 'Select your account role.';

    setErrors(issues);
    const firstError = Object.keys(issues)[0];
    if (firstError) fields[firstError].focus();
    else void login(email.trim(), password, roleName);
  }

  function handleChange(event) {
    const { name, value } = event.target;
    if (name === 'email') setEmail(value);
    else if (name === 'password') setPassword(value);
    else setRoleName(value);
    setErrors(current => ({ ...current, [name]: undefined }));
    clearError();
  }

  return (
    <form className="login-form" noValidate onSubmit={handleSubmit}>
      <h1>Welcome Back</h1>
      <p>Sign in to access GridWatch.</p>

      <label htmlFor="email">Email address</label>
      <div className="login-field">
        <Icon name="mail" />
        <input id="email" name="email" type="email" autoComplete="username"
          placeholder="Enter your email address" required disabled={pending} value={email} onChange={handleChange}
          aria-invalid={!!errors.email} aria-describedby={errors.email ? 'email-error' : undefined} />
      </div>
      {errors.email && <p id="email-error" role="alert">{errors.email}</p>}

      <label htmlFor="password">Password</label>
      <div className="login-field">
        <Icon name="lock" />
        <input id="password" name="password" type={visible ? 'text' : 'password'}
          autoComplete="current-password" placeholder="Enter your password"
          required disabled={pending} value={password} onChange={handleChange}
          aria-invalid={!!errors.password} aria-describedby={errors.password ? 'password-error' : undefined} />
        <button type="button" aria-label={visible ? 'Hide password' : 'Show password'}
          onClick={() => setVisible(!visible)}>
          <Icon name={visible ? 'eyeOff' : 'eye'} />
        </button>
      </div>
      {errors.password && <p id="password-error" role="alert">{errors.password}</p>}

      <label htmlFor="role_name">Role</label>
      <div className="login-field">
        <select id="role_name" name="role_name" required disabled={pending} value={roleName}
          onChange={handleChange} aria-invalid={!!errors.role_name}
          aria-describedby={errors.role_name ? 'role-error' : undefined}>
          <option value="">Select your role</option>
          {roles.map(role => <option key={role} value={role}>{role}</option>)}
        </select>
      </div>
      {errors.role_name && <p id="role-error" role="alert">{errors.role_name}</p>}

      <button className="primary-action" type="submit" disabled={pending}>
        {pending ? 'Signing in…' : 'Sign In'} <Icon name="arrow" />
      </button>
      {error && <p role="alert">{error}</p>}
      <p role="status">{pending && 'Signing in…'}</p>
      <div className="registration-links">
        <button type="button" disabled={pending} onClick={()=>switchMode('request')}>Request an account</button>
        <button type="button" disabled={pending} onClick={()=>switchMode('signup')}>Sign Up with invitation</button>
      </div>
    </form>
  );
}

export default function Login() {
  const [mode,switchMode] = useState('login');
  return (
    <main className="login">
      <div className="login__intro theme-surface">
        <ThemeArtwork className="login__art" />
        <Brand />
        <div className="login__copy">
          <p className="eyebrow">Utility Management Platform</p>
          <h2>Monitor. Manage. <span>Maintain.</span></h2>
          <p>A unified platform for outage management, field crews, assets and grid operations.</p>
        </div>
      </div>
      <ThemeToggle />
      {mode==='login' ? <LoginForm switchMode={switchMode} /> :
        <RegistrationForm key={mode} mode={mode} switchMode={switchMode} />}
    </main>
  );
}
