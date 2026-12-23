// Resolve before styles load. Keep in sync with src/theme/theme.js.
let savedTheme;
try {
  savedTheme = localStorage.getItem('gridwatch-theme');
} catch {
  // Storage may be disabled.
}
const dark = savedTheme === 'dark' ||
  (savedTheme !== 'light' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
document.documentElement.dataset.theme = dark ? 'dark' : 'light';
