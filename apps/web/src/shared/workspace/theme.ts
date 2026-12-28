/** The app's look: light, dark, or as the device says. */
export type Theme = 'light' | 'dark' | 'system';
const THEME_KEY = 'ew.theme';
export function readTheme(): Theme {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t === 'light' || t === 'dark' ? t : 'system';
  } catch {
    return 'system';
  }
}
/** Light, dark, or as the device says; remembered in this browser. */
export function applyTheme(t: Theme = readTheme()): void {
  if (t === 'system') delete document.documentElement.dataset['theme'];
  else document.documentElement.dataset['theme'] = t;
  try {
    if (t === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, t);
  } catch {
    // Without storage the choice lasts until the page closes.
  }
}
