export const themeKey = 'gridwatch-theme';
export const systemQuery = '(prefers-color-scheme: dark)';

export function readPreference() {
  try {
    const value = localStorage.getItem(themeKey);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

export function systemTheme() {
  return window.matchMedia?.(systemQuery).matches ? 'dark' : 'light';
}
