// src/core/settings.js
// Настройки приложения

export async function getSettings() {
  return await window.api.getSettings();
}

export async function setSettings(settings) {
  return await window.api.setSettings(settings);
}

export async function loadPinnedProjects() {
  try {
    const settings = await getSettings();
    return settings.pinnedProjects || [];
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