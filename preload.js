// preload.js
const { contextBridge, ipcRenderer } = require('electron');

// Экспонируем безопасное API для рендерера
contextBridge.exposeInMainWorld('api', {
  // ---- БАЗА ДАННЫХ ----
  readDb: () => ipcRenderer.invoke('read-db'),
  saveDb: (data) => ipcRenderer.invoke('save-db', data),
// ---- ФАЙЛОВАЯ СИСТЕМА ----
  fileExists: (filePath) => ipcRenderer.invoke('file-exists', filePath),
  // ---- PATH UTILS (для renderer) ----
  path: {
    dirname: (p) => ipcRenderer.invoke('path-dirname', p),
    basename: (p) => ipcRenderer.invoke('path-basename', p)
  },
  // ---- НАСТРОЙКИ ----
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSettings: (settings) => ipcRenderer.invoke('set-settings', settings),

  // ---- TIMETRACKER ----
  launchTimeTracker: () => ipcRenderer.invoke('launch-timetracker'),
  syncTimeTracker: () => ipcRenderer.invoke('sync-timetracker'),

  // ---- ОТЧЁТЫ ----
  exportPdf: (html) => ipcRenderer.invoke('report:pdf', html),
  exportExcel: (aoa, defaultName) => ipcRenderer.invoke('report:excel', aoa, defaultName),

  // ---- СОБЫТИЯ (подписка) ----
  onSyncImported: (callback) => {
    ipcRenderer.on('sync:imported', (event, data) => callback(data));
  },
  onNetworkStatus: (callback) => {
    ipcRenderer.on('network:status', (event, status) => callback(status));
  },
  onDbConflict: (callback) => {
    ipcRenderer.on('db:conflict', (event) => callback());
  },
  // Событие: открыть диалог добавления проекта (пришло из main при вызове с --open-add-project)
  onOpenAddProject: (callback) => {
    ipcRenderer.on('open-add-project', () => callback());
  },

  // ---- ДИАЛОГ ДОБАВЛЕНИЯ ПРОЕКТА ----
  // Уведомить main, что диалог закрыт (сохранение или отмена).
  // Main сам решит, возвращать ли окно в трей.
  notifyAddProjectDialogClosed: () => ipcRenderer.send('add-project-dialog-closed'),

  // ---- ПРОЕКТЫ И УЧАСТНИКИ ----
  getUserProjects: (empId) => ipcRenderer.invoke('get-user-projects', empId),
  addProjectMember: (projectId, employeeId) => ipcRenderer.invoke('add-project-member', projectId, employeeId),
  isProjectMember: (projectId, employeeId) => ipcRenderer.invoke('is-project-member', projectId, employeeId),
  hideProjectForUser: (projectId, employeeId) => ipcRenderer.invoke('hide-project-for-user', projectId, employeeId),

  // ---- НАТИВНЫЕ ДИАЛОГИ ВЫБОРА БД ----
  selectDbFile: () => ipcRenderer.invoke('dialog:select-db-file'),
  selectFolder: () => ipcRenderer.invoke('dialog:select-folder'),
  selectExe: () => ipcRenderer.invoke('dialog:select-exe'),
  createNewDb: (folderPath, fileName) =>
    ipcRenderer.invoke('dialog:create-new-db', folderPath, fileName),
});