import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { useAuth } from './AuthContext.js';
import { destination, hasPermission } from './session.js';

function SessionStatus() {
  const { status, error, restore } = useAuth();
  return (
    <main className="session-status">
      {status === 'loading' ? (
        <p role="status">Checking your session…</p>
      ) : (
        <>
          <h1>Unable to connect</h1>
          <p role="alert">{error}</p>
          <button className="primary-action" type="button" onClick={restore}>Try again</button>
        </>
      )}
    </main>
  );
}

export function RequireSession() {
  const { status, user } = useAuth();
  const location = useLocation();
  if (status === 'loading' || status === 'error') return <SessionStatus />;
  if (status !== 'authenticated') {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return <Outlet key={user.user_id} />;
}

export function AnonymousOnly() {
  const { status, user } = useAuth();
  const location = useLocation();
  if (status === 'loading' || status === 'error') return <SessionStatus />;
  if (status === 'authenticated') {
    return <Navigate to={destination(location.state?.from, user)} replace />;
  }
  return <Outlet />;
}

export function RequirePermission({ permission, children }) {
  const { user } = useAuth();
  if (hasPermission(user, permission)) return children;
  return (
    <section className="session-status session-status--inline" aria-labelledby="access-denied">
      <h2 id="access-denied">Access denied</h2>
      <p>You do not have permission to view this page.</p>
      <Link to="/dashboard">Return to dashboard</Link>
    </section>
  );
}
