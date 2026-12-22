import NotificationIndicator from './NotificationIndicator.jsx';
import { useState, useEffect } from 'react';
import Icon from './Icon.jsx';
import ThemeToggle from './ThemeToggle.jsx';
import { useAuth } from '../auth/AuthContext.js';


function LocalTime() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <time dateTime={now.toISOString()}>
      <span><Icon name="calendar" />{now.toLocaleDateString('en-US', {
        weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
      })}</span>
      <span><Icon name="clock" />{now.toLocaleTimeString('en-US', {
        hour: '2-digit', minute: '2-digit',
      })}</span>
    </time>
  );
}

export default function Header({
  title = 'Dashboard',
  isMobileOpen = false,
  onMenuToggle,
  menuButtonRef,
}) {
  const { user, busy, error, logout } = useAuth();
  return (
    <header className="header">
      <button
        ref={menuButtonRef}
        type="button"
        className="header__menu-toggle"
        aria-label={isMobileOpen ? 'Close navigation' : 'Open navigation'}
        aria-controls="sidebar"
        aria-expanded={isMobileOpen}
        onClick={onMenuToggle}
      >
        <Icon name={isMobileOpen ? 'close' : 'menu'} />
      </button>
      <h1 className="header__title">{title}</h1>
      <LocalTime />
      <NotificationIndicator key={user.user_id} />
      <ThemeToggle />
      <div className="header__account">
        <div className="header__identity">
          <strong>{user.full_name}</strong>
          <span>{user.role.role_name}</span>
        </div>
        <button type="button" className="header__sign-out" disabled={busy === 'logout'} onClick={logout}>
          {busy === 'logout' ? 'Signing out…' : 'Sign out'}
        </button>
      </div>
      {error && <p className="header__auth-error" role="alert">{error}</p>}
    </header>
  );
}
