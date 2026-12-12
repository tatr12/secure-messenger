const THEME_STORAGE_KEY = 'voiden.theme';

export function readThemePreference() {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    if (value === 'light' || value === 'dark') return value;
  } catch {
    // The device theme still works if browser storage is blocked.
  }
  return 'system';
}

export function applyThemePreference(theme) {
  document.documentElement.dataset.theme = theme;
}

export function saveThemePreference(theme) {
  applyThemePreference(theme);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Keep the theme active for the current page.
  }
}
