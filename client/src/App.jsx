
import './App.css';

function App() {
  return (
    <main className="home-container">
      <nav className="navbar">
        <a className="brand" href="/">
          <span className="brand-icon">G</span>
          GridWatch
        </a>

        <span className="environment-label">
          Development Environment
        </span>
      </nav>

      <section className="hero-section">
        <div className="status-indicator">
          <span className="status-dot"></span>
          Frontend Initialized
        </div>

        <h1>
          Welcome to <span>GridWatch</span>
        </h1>

        <p className="hero-description">
          Utility Outage, Field Crew, Asset Inspection
          and Preventive Maintenance Platform.
        </p>

        <div className="setup-card">
          <h2>Frontend Foundation</h2>

          <p>
            The React application is running successfully.
            The initial frontend configuration is in place.
          </p>

          <ul>
            <li>React application initialized</li>
            <li>React Router configured</li>
            <li>Centralized Axios service configured</li>
            <li>Environment configuration prepared</li>
          </ul>

          <div className="setup-footer">
            GridWatch Development
          </div>
        </div>
      </section>

      <footer className="footer">
        GridWatch © 2026 | Development Version
      </footer>
    </main>
  );
}

export default App;
