// src/main-app.js
// Точка входа – импортируем и запускаем приложение

import { initApp } from './core/app.js';
import { initTheme } from './ui/theme.js';
import { showAlert, showConfirm, showPrompt, showToast } from './ui/modal.js';
import { showLoader, hideLoader } from './ui/loader.js';
import { getDb, saveDb } from './core/db.js';
import { getSettings, setSettings } from './core/settings.js';
import { getCurrentUser, setCurrentUser, loadUserData, logout } from './core/auth.js';

// Экспортируем в глобальный объект window для обратной совместимости
window.showAlert = showAlert;
window.showConfirm = showConfirm;
window.showPrompt = showPrompt;
window.showToast = showToast;
window.showLoader = showLoader;
window.hideLoader = hideLoader;
window.getDb = getDb;
window.saveDb = saveDb;
window.getSettings = getSettings;
window.setSettings = setSettings;
window.getCurrentUser = getCurrentUser;
window.setCurrentUser = setCurrentUser;
window.loadUserData = loadUserData;
window.logout = logout;

// Импортируем функции загрузки вкладок и делаем их глобальными
import { loadTimerTab } from './modules/calendar/index.js';
import { loadProjectsTab, openProjectCard } from './modules/projects/index.js';
import { loadFormatsTab } from './modules/formats/index.js';
import { loadReportsTab } from './modules/reports/index.js';
import { loadAbsencesTab } from './modules/absences/index.js';
import { loadHelpTab } from './modules/help/index.js'; // <-- НОВАЯ СТРОКА

window.loadTimerTab = loadTimerTab;
window.loadProjectsTab = loadProjectsTab;
window.openProjectCard = openProjectCard;
window.loadFormatsTab = loadFormatsTab;
window.loadReportsTab = loadReportsTab;
window.loadAbsencesTab = loadAbsencesTab;
window.loadHelpTab = loadHelpTab; // <-- НОВАЯ СТРОКА

// Глобальное состояние
if (!window.appState) {
  window.appState = {
    currentUser: null,
    db: null,
    settings: {},
    pinnedProjects: []
  };
}

// Инициализация темы (автономно)
initTheme();

// Ждём полной загрузки DOM, затем запускаем приложение
document.addEventListener('DOMContentLoaded', () => {
  console.log('DOM загружен, запускаю initApp()');
  initApp();
});

console.log('✅ main-app.js загружен (ожидает DOM)');
// Включаем проверку орфографии для всех полей ввода при загрузке и при открытии модалок
document.addEventListener('focusin', (e) => {
  if (e.target.tagName === 'INPUT' && e.target.type === 'text' || e.target.tagName === 'TEXTAREA') {
    if (!e.target.hasAttribute('spellcheck')) {
      e.target.setAttribute('spellcheck', 'true');
    }
  }
});