import { reapplyHostBranding } from '../family-apps/branding';

// Light or dark (owner's review 2026-11-13): light by default, whatever the phone's setting; the choice is kept on
// this device only.
export type Theme = 'light' | 'dark';
const KEY = 'qurba.theme';

export function getTheme(): Theme {
  try { return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
}

export function applyTheme(t: Theme = getTheme()): void {
  document.documentElement.dataset.theme = t;
  if (!reapplyHostBranding()) {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() || '');
  }
}

export function setTheme(t: Theme): void {
  try { localStorage.setItem(KEY, t); } catch { /* private mode: this page only */ }
  applyTheme(t);
}
