import { useTheme } from '../theme/useTheme.js';
import '../styles/theme-toggle.css';

export default function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label="Dark mode"
      aria-pressed={theme === 'dark'}
      onClick={toggleTheme}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
      </svg>
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M21 14A9.3 9.3 0 0 1 10 3a9.2 9.2 0 1 0 11 11Z" />
      </svg>
    </button>
  );
}
