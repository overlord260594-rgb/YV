// src/modules/calendar/pinned.js
// Закрепление проектов

import { getSettings, setSettings } from '../../core/settings.js';
import { renderCalendar } from './index.js';

export async function loadPinnedProjects() {
  try {
    const settings = await getSettings();
    window.appState.pinnedProjects = settings.pinnedProjects || [];
    return window.appState.pinnedProjects;
  } catch (e) {
    console.error('Ошибка загрузки закреплённых проектов:', e);
    return [];
  }
}

export async function savePinnedProjects(pinnedProjects) {
  try {
    await setSettings({ pinnedProjects });
    return true;
  } catch (e) {
    console.error('Ошибка сохранения закреплённых проектов:', e);
    return false;
  }
}

export async function togglePinProject(projectId) {
  const pinned = window.appState.pinnedProjects || [];
  const index = pinned.indexOf(projectId);
  if (index >= 0) {
    pinned.splice(index, 1);
  } else {
    pinned.push(projectId);
  }
  window.appState.pinnedProjects = pinned;
  await savePinnedProjects(pinned);
  renderCalendar();
}