import { Link } from 'react-router';

export default function NotFound() {
  return (
    <main className="not-found">
      <h1>404</h1>
      <p>The requested page was not found.</p>
      <Link to="/dashboard">Return to Dashboard</Link>
    </main>
  );
}
