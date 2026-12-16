// src/ui/theme.js
// Управление темой

const THEME_KEY = 'app_theme';

let currentTheme = 'light';

export function getStoredTheme() {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch (e) {
    return null;
  }
}

export function setStoredTheme(theme) {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch (e) {}
}

export function applyTheme(theme) {
  const html = document.documentElement;
  if (theme === 'dark') {
    html.classList.add('dark');
  } else {
    html.classList.remove('dark');
  }
  currentTheme = theme;
  updateToggleButton(theme);
  window.dispatchEvent(new CustomEvent('themeChanged', { detail: { theme } }));
}

export function getCurrentTheme() {
  return currentTheme;
}

function updateToggleButton(theme) {
  const btn = document.getElementById('themeToggleBtn');
  if (!btn) return;
  if (theme === 'dark') {
    btn.innerHTML = '<span>☀️</span><span>Светлая</span>';
    btn.title = 'Переключить на светлую тему';
  } else {
    btn.innerHTML = '<span>🌙</span><span>Тёмная</span>';
    btn.title = 'Переключить на тёмную тему';
  }
}

export function toggleTheme() {
  const current = getStoredTheme() || 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  setStoredTheme(next);
  applyTheme(next);
}

export function initTheme() {
  const stored = getStoredTheme();
  let theme = stored;
  if (!theme) {
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      theme = 'dark';
    } else {
      theme = 'light';
    }
  }
  applyTheme(theme);

  if (!stored && window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
      applyTheme(e.matches ? 'dark' : 'light');
    });
  }

  const btn = document.getElementById('themeToggleBtn');
  if (btn) {
    btn.addEventListener('click', toggleTheme);
  }
}