// src/core/auth.js
// Авторизация и работа с пользователем
import { getDb } from './db.js';
import { setSettings } from './settings.js';

let currentUser = null;

export function getCurrentUser() {
  return currentUser;
}

export function setCurrentUser(user) {
  currentUser = user;
  window.appState.currentUser = user;
}

export async function loadUserData(userId) {
  const db = await getDb();
  if (!db) return false;
  const stmt = db.prepare("SELECT id, name, role FROM employees WHERE id = ?");
  stmt.bind([userId]);
  let loaded = false;
  if (stmt.step()) {
    const row = stmt.getAsObject();
    currentUser = { id: row.id, name: row.name, role: row.role };
    window.appState.currentUser = currentUser;
    loaded = true;
    console.log('Пользователь загружен:', currentUser);
  }
  stmt.free();
  return loaded;
}

export async function logout() {
  currentUser = null;
  window.appState.currentUser = null;
  window.appState.db = null;
  await setSettings({ currentEmployeeId: null });
}