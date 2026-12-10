
import { BrowserRouter, Routes, Route } from 'react-router';
import App from '../App.jsx';

function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<App />} />
        <Route
          path="*"
          element={
            <main className="not-found">
              <h1>404</h1>
              <p>The requested page was not found.</p>
              <a href="/">Return Home</a>
            </main>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}

export default AppRouter;
