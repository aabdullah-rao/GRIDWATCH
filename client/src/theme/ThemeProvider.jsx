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
    // The pre-paint script already selected the initial theme.
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const animate = root.dataset.theme !== theme && !motion?.matches;
    if (animate) root.toggleAttribute('data-theme-changing', true);
    root.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]').content =
      getComputedStyle(root).getPropertyValue('--page').trim();

    if (!animate) return;
    // Follow the browser's timeline even in a throttled tab. The root
    // surface transition spans the shared colors; artwork fades independently.
    let current = true;
    const transitions = root.getAnimations().filter(animation =>
      animation.transitionProperty === 'background-color' ||
      animation.animationName === 'theme-contrast'
    );
    Promise.allSettled(transitions.map(animation => animation.finished)).then(() => {
      if (current) root.removeAttribute('data-theme-changing');
    });
    return () => {
      current = false;
      root.removeAttribute('data-theme-changing');
    };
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
