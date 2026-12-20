import { useEffect, useLayoutEffect, useState } from 'react';
import { ThemeContext } from './ThemeContext.js';
import { readPreference, systemQuery, systemTheme, themeKey } from './theme.js';

export default function ThemeProvider({ children }) {
  const [preference, setPreference] = useState(readPreference);
  const [system, setSystem] = useState(systemTheme);
  const theme = preference ?? system;

  useEffect(() => {
    if (preference || !window.matchMedia) return;
    const media = window.matchMedia(systemQuery);
    const sync = () => setSystem(media.matches ? 'dark' : 'light');
    media.addEventListener('change', sync);
    sync();
    return () => media.removeEventListener('change', sync);
  }, [preference]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]').content =
      getComputedStyle(root).getPropertyValue('--page').trim();
  }, [theme]);

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setPreference(next);
    try {
      localStorage.setItem(themeKey, next);
    } catch {
      // Keep the explicit choice in memory when persistence is blocked.
    }
  }

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}
