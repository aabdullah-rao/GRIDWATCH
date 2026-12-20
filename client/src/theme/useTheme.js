import { useContext } from 'react';
import { ThemeContext } from './ThemeContext.js';

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme requires ThemeProvider');
  return context;
}
