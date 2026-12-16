// src/core/app.js
// Инициализация приложения: вход, сотрудники, вкладки, настройки

import { getCurrentUser, setCurrentUser, loadUserData, logout } from './auth.js';
import { getSettings, setSettings } from './settings.js';
import { showAlert, showConfirm, showPrompt, showToast } from '../ui/modal.js';
import { showLoader, hideLoader } from '../ui/loader.js';
import { initTheme } from '../ui/theme.js';
import { projRows } from './utils.js';
import { loadTimerTab } from '../modules/calendar/index.js';
import { loadProjectsTab, openProjectCard, showAddProjectDialog } from '../modules/projects/index.js';
import { loadFormatsTab } from '../modules/formats/index.js';
import { loadReportsTab } from '../modules/reports/index.js';
import { loadAbsencesTab } from '../modules/absences/index.js';
import { loadHelpTab } from '../modules/help/index.js'; // <-- НОВАЯ СТРОКА
import { getDb, saveDb, clearDbCache, refreshFromMain } from './db.js';
import { clearCache as clearCalendarCache } from '../modules/calendar/data.js';

// Глобальное состояние
window.appState = window.appState || {
  currentUser: null,
  db: null,
  settings: {},
  pinnedProjects: []
};

// Флаг для предотвращения параллельной синхронизации
let syncInProgress = false;

// ========== УПРАВЛЕНИЕ СОТРУДНИКАМИ (UI) ==========

async function renderEmployeeGrid() {
  const db = await getDb();
  if (!db) return;
  const stmt = db.prepare("SELECT id, name, position, role FROM employees WHERE active = 1 ORDER BY name");
  stmt.bind([]);
  const grid = document.getElementById('employeeGrid');
  grid.innerHTML = '';
  let hasRows = false;
  while (stmt.step()) {
    hasRows = true;
    const row = stmt.getAsObject();
    const id = row.id;
    const name = row.name || 'Без имени';
    const position = row.position || '';
    const role = row.role || 'user';
    const tile = document.createElement('div');
    tile.className = 'bg-gray-100 hover:bg-blue-100 border border-gray-300 rounded-lg p-4 cursor-pointer text-center transition-colors duration-150';
    tile.innerHTML = `<div class="text-lg font-semibold">${name}</div>
      <div class="text-sm text-gray-600">${position}</div>
      <div class="text-xs text-gray-400 mt-1">${role === 'manager' ? 'Руководитель' : 'Сотрудник'}</div>`;
    tile.addEventListener('click', async () => {
      const loaded = await loadUserData(id);
      if (loaded) {
        document.getElementById('authModal').style.display = 'none';
        await setSettings({ currentEmployeeId: id });
        document.getElementById('currentUser').textContent = `Сотрудник: ${window.appState.currentUser.name}`;
        switchTab('timer');
      } else {
        await showAlert('Не удалось загрузить данные пользователя', 'error');
      }
    });
    grid.appendChild(tile);
  }
  stmt.free();
  if (!hasRows) {
    grid.innerHTML = '<div class="col-span-full text-center text-gray-500">Нет активных сотрудников</div>';
  }
}

async function checkEmployees() {
  const db = await getDb();
  if (!db) return;
  const stmt = db.prepare("SELECT COUNT(*) FROM employees");
  stmt.bind([]);
  let count = 0;
  if (stmt.step()) count = stmt.get(0);
  stmt.free();
  window.appState.employeeCount = count;
}

async function ensureEmployeeHandling() {
  const db = await getDb();
  if (!db) {
    const grid = document.getElementById('employeeGrid');
    grid.innerHTML = '<div class="col-span-full text-center text-red-500">Не удалось загрузить базу данных. Проверьте путь в настройках.</div>';
    document.getElementById('authModal').style.display = 'flex';
    return;
  }
  try {
    const stmt = db.prepare("SELECT COUNT(*) FROM employees");
    stmt.bind([]);
    let count = 0;
    if (stmt.step()) count = stmt.get(0);
    stmt.free();
    if (count === 0) {
      showFirstEmployeeForm();
      return;
    }
    // Авто-вход, если сотрудник уже выбран в настройках
    const savedEmpId = window.appState.settings && window.appState.settings.currentEmployeeId;
    if (savedEmpId) {
      const loaded = await loadUserData(savedEmpId);
      if (loaded) {
        document.getElementById('authModal').style.display = 'none';
        document.getElementById('currentUser').textContent = `Сотрудник: ${window.appState.currentUser.name}`;
        switchTab('timer');
        return;
      }
    }
    await renderEmployeeGrid();
    document.getElementById('authModal').style.display = 'flex';
  } catch (err) {
    console.error('Ошибка при проверке сотрудников:', err);
    document.getElementById('employeeGrid').innerHTML = '<div class="col-span-full text-center text-red-500">Ошибка при загрузке данных: ' + err.message + '</div>';
    document.getElementById('authModal').style.display = 'flex';
  }
}

function showFirstEmployeeForm() {
  document.getElementById('authModal').style.display = 'none';
  const oldModal = document.getElementById('firstEmployeeModal');
  if (oldModal) oldModal.remove();

  const modal = document.createElement('div');
  modal.id = 'firstEmployeeModal';
  modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center';
  modal.innerHTML = `<div class="bg-white rounded-lg p-8 w-96">
    <h2 class="text-xl font-bold mb-4">Добавление первого сотрудника</h2>
    <div class="mb-4">
      <label class="block text-sm font-medium mb-1">ФИО</label>
      <input id="newEmployeeName" type="text" class="w-full border rounded p-2" placeholder="Иванов Иван Иванович">
    </div>
    <div class="mb-4">
      <label class="block text-sm font-medium mb-1">Должность</label>
      <input id="newEmployeePosition" type="text" class="w-full border rounded p-2" placeholder="Главный специалист">
    </div>
    <div class="mb-4">
      <label class="block text-sm font-medium mb-1">Роль</label>
      <select id="newEmployeeRole" class="w-full border rounded p-2">
        <option value="user">Пользователь</option>
        <option value="manager">Руководитель</option>
      </select>
    </div>
    <button id="saveFirstEmployeeBtn" class="w-full bg-blue-500 text-white py-2 rounded hover:bg-blue-600">Добавить и войти</button>
  </div>`;
  document.body.appendChild(modal);

  document.getElementById('saveFirstEmployeeBtn').addEventListener('click', async () => {
    const nameInput = modal.querySelector('#newEmployeeName');
    const positionInput = modal.querySelector('#newEmployeePosition');
    const roleSelect = modal.querySelector('#newEmployeeRole');
    const name = nameInput.value.trim();
    const position = positionInput.value.trim();
    const role = roleSelect.value;
    if (!name || !position) {
      await showAlert('Заполните ФИО и должность', 'warn');
      return;
    }
    const db = await getDb();
    if (!db) { await showAlert('База данных не загружена', 'error'); return; }
    try {
      const insertStmt = db.prepare("INSERT INTO employees (name, position, role, active) VALUES (?, ?, ?, 1)");
      insertStmt.run([name, position, role]);
      insertStmt.free();
      await saveDb();
      const idResult = db.exec("SELECT last_insert_rowid()");
      const newId = idResult[0].values[0][0];
      const loaded = await loadUserData(newId);
      if (!loaded) { await showAlert('Не удалось загрузить данные сотрудника после добавления', 'error'); return; }
      await setSettings({ currentEmployeeId: newId });
      modal.remove();
      document.getElementById('currentUser').textContent = `Сотрудник: ${window.appState.currentUser.name}`;
      document.getElementById('authModal').style.display = 'none';
      switchTab('timer');
    } catch (err) {
      console.error('Ошибка добавления:', err);
      await showAlert('Не удалось добавить сотрудника: ' + err.message, 'error');
    }
  });
}

// ========== ПЕРЕКЛЮЧЕНИЕ ВКЛАДОК ==========
function switchTab(tabName) {
  document.querySelectorAll('.tab-content').forEach(el => el.classList.add('hidden'));
  document.getElementById(`tab-${tabName}`).classList.remove('hidden');
  document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
  document.querySelector(`.tab-btn[data-tab="${tabName}"]`).classList.add('active');
  showLoader('Загрузка...');
  setTimeout(async () => {
    try {
      if (tabName === 'timer') await loadTimerTab();
      else if (tabName === 'projects') await loadProjectsTab();
      else if (tabName === 'formats') await loadFormatsTab();
      else if (tabName === 'reports') await loadReportsTab();
      else if (tabName === 'absences') await loadAbsencesTab();
      else if (tabName === 'help') await loadHelpTab(); // <-- НОВАЯ СТРОКА
    } catch (e) {
      console.error('Ошибка загрузки вкладки:', e);
      await showAlert('Ошибка загрузки вкладки: ' + e.message, 'error');
    } finally {
      hideLoader();
    }
  }, 50);
}

// ========== ВЫХОД ==========
async function handleLogout() {
  await logout();
  document.getElementById('authModal').style.display = 'flex';
  await renderEmployeeGrid();
  document.getElementById('currentUser').textContent = 'Сотрудник: не выбран';
  await setSettings({ currentEmployeeId: null });
  switchTab('timer');
}

// ========== НАСТРОЙКИ (UI) ==========
function openSettings() {
  document.getElementById('settingsModal').classList.remove('hidden');
  document.getElementById('settingsModal').style.display = 'flex';
  document.getElementById('dbPathInput').value = window.appState.settings.dbPath || '';
  document.getElementById('ttPathInput').value = window.appState.settings.timeTrackerPath || '';
  if (!window._calendarSettingsInited) {
    initCalendarSettings();
    window._calendarSettingsInited = true;
  }
  const employeesTab = document.querySelector('.settings-tab[data-tab="employees"]');
  if (employeesTab && employeesTab.classList.contains('active')) {
    loadEmployeesTable();
  }
  const calendarTab = document.querySelector('.settings-tab[data-tab="calendar"]');
  if (calendarTab && calendarTab.classList.contains('active')) {
    loadCalendarPreview();
  }
}

function closeSettings() {
  document.getElementById('settingsModal').style.display = 'none';
}

async function saveSettings() {
  const dbPath = document.getElementById('dbPathInput').value.trim();
  const ttPath = document.getElementById('ttPathInput').value.trim();
  if (!dbPath) {
    await showAlert('Укажите путь к базе данных', 'warn');
    return;
  }
  showLoader('Сохранение настроек...');
  try {
    await setSettings({ dbPath, timeTrackerPath: ttPath });
    window.appState.settings.dbPath = dbPath;
    window.appState.settings.timeTrackerPath = ttPath;
    window.appState.db = null; // сброс кэша БД
    await getDb();
    hideLoader(); // Скрываем лоадер ДО показа окна
    closeSettings();
    await showAlert('Настройки сохранены', 'success');
  } catch (e) {
    hideLoader();
    await showAlert('Ошибка сохранения: ' + e.message, 'error');
  }
}

function browseDb() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.db,.sqlite';
  input.onchange = (e) => {
    if (e.target.files.length > 0) {
      document.getElementById('dbPathInput').value = e.target.files[0].path;
    }
  };
  input.click();
}

async function browseTt() {
  const filePath = await window.api.selectExe();
  if (filePath) {
    document.getElementById('ttPathInput').value = filePath;
  }
}

// ========== УПРАВЛЕНИЕ СОТРУДНИКАМИ В НАСТРОЙКАХ ==========
async function loadEmployeesTable() {
  const tbody = document.getElementById('employeesTableBody');
  const db = await getDb();
  if (!db) {
    tbody.innerHTML = '<tr><td colspan="6" class="text-center p-4 text-red-500">БД не загружена</td></tr>';
    return;
  }
  try {
    const stmt = db.prepare("SELECT id, name, position, role, active FROM employees ORDER BY name");
    stmt.bind([]);
    let html = '';
    let hasRows = false;
    while (stmt.step()) {
      hasRows = true;
      const row = stmt.getAsObject();
      const id = row.id;
      const name = row.name || '';
      const position = row.position || '';
      const role = row.role || 'user';
      const active = row.active || 1;
      const statusText = active === 1 ? 'Активен' : 'Неактивен';
      const statusColor = active === 1 ? 'text-green-600' : 'text-red-600';
      const safeName = name.replace(/"/g, '&quot;');
      const safePosition = position.replace(/"/g, '&quot;');
      html += `<tr>
        <td class="border p-2">${id}</td>
        <td class="border p-2">${name}</td>
        <td class="border p-2">${position}</td>
        <td class="border p-2">${role === 'manager' ? 'Руководитель' : 'Пользователь'}</td>
        <td class="border p-2"><span class="${statusColor}">${statusText}</span></td>
        <td class="border p-2 text-center">
          <button class="text-blue-500 hover:text-blue-700 edit-employee-btn mr-2" data-id="${id}" data-name="${safeName}" data-position="${safePosition}" data-role="${role}">✏️</button>
          <button class="text-red-500 hover:text-red-700 delete-employee-btn" data-id="${id}">🗑️</button>
        </td>
      </tr>`;
    }
    stmt.free();
    if (!hasRows) {
      tbody.innerHTML = '<tr><td colspan="6" class="text-center p-4 text-gray-500">Нет сотрудников</td></tr>';
    } else {
      tbody.innerHTML = html;
    }

    tbody.querySelectorAll('.edit-employee-btn').forEach(btn => {
      btn.addEventListener('click', function() {
        const id = parseInt(this.dataset.id);
        const name = this.dataset.name;
        const position = this.dataset.position;
        const role = this.dataset.role || 'user';
        showEditEmployeeModal(id, name, position, role);
      });
    });
    tbody.querySelectorAll('.delete-employee-btn').forEach(btn => {
      btn.addEventListener('click', function() {
        const id = parseInt(this.dataset.id);
        deleteEmployee(id);
      });
    });
  } catch (err) {
    console.error('Ошибка загрузки сотрудников:', err);
    tbody.innerHTML = `<tr><td colspan="6" class="text-center p-4 text-red-500">Ошибка: ${err.message}</td></tr>`;
  }
}

function showAddEmployeeModal() {
  const authModal = document.getElementById('authModal');
  if (authModal) {
    authModal.style.display = 'none';
    authModal.classList.add('hidden');
  }
  const modal = document.getElementById('addEmployeeModal');
  if (!modal) {
    alert('Ошибка: модалка добавления не найдена');
    return;
  }
  // --- Очистка полей ---
  const nameInput = document.getElementById('newEmployeeFullName');
  const positionInput = document.getElementById('newEmployeePosition');
  const roleSelect = document.getElementById('newEmployeeRole');
  nameInput.disabled = false;
  nameInput.readOnly = false;
  positionInput.disabled = false;
  positionInput.readOnly = false;
  nameInput.value = '';
  positionInput.value = '';
  roleSelect.value = 'user';
  document.getElementById('editEmployeeId').value = '';
  document.getElementById('employeeModalTitle').textContent = 'Добавление сотрудника';

  // --- ИСПРАВЛЕНИЕ: удаляем hidden и показываем модалку ---
  modal.classList.remove('hidden');
  modal.style.display = 'flex';
  modal.style.zIndex = '99999';
  modal.style.pointerEvents = 'auto';

  setTimeout(() => nameInput.focus(), 100);
}

function showEditEmployeeModal(id, name, position, role) {
  const authModal = document.getElementById('authModal');
  if (authModal) authModal.style.display = 'none';
  const modal = document.getElementById('addEmployeeModal');
  if (!modal) {
    alert('Ошибка: модалка редактирования не найдена');
    return;
  }
  // --- Заполнение полей ---
  const nameInput = document.getElementById('newEmployeeFullName');
  const positionInput = document.getElementById('newEmployeePosition');
  const roleSelect = document.getElementById('newEmployeeRole');
  nameInput.disabled = false;
  nameInput.readOnly = false;
  positionInput.disabled = false;
  positionInput.readOnly = false;
  nameInput.value = name;
  positionInput.value = position;
  roleSelect.value = role;
  document.getElementById('editEmployeeId').value = id;
  document.getElementById('employeeModalTitle').textContent = 'Редактирование сотрудника';

  // --- ИСПРАВЛЕНИЕ: удаляем hidden и показываем модалку ---
  modal.classList.remove('hidden');
  modal.style.display = 'flex';
  modal.style.zIndex = '99999';
  modal.style.pointerEvents = 'auto';

  setTimeout(() => nameInput.focus(), 100);
}

function closeAddEmployeeModal() {
  const modal = document.getElementById('addEmployeeModal');
  if (modal) {
    // --- ИСПРАВЛЕНИЕ: скрываем модалку, добавляя hidden ---
    modal.classList.add('hidden');
    modal.style.display = 'none';
  }
  const authModal = document.getElementById('authModal');
  if (authModal && !window.appState.currentUser) {
    authModal.classList.remove('hidden');
    authModal.style.display = 'flex';
  }
  // --- Очистка полей ---
  const nameInput = document.getElementById('newEmployeeFullName');
  const positionInput = document.getElementById('newEmployeePosition');
  if (nameInput) nameInput.value = '';
  if (positionInput) positionInput.value = '';
  document.getElementById('editEmployeeId').value = '';
  document.getElementById('employeeModalTitle').textContent = 'Добавление сотрудника';
}

async function saveNewEmployee() {
  const name = document.getElementById('newEmployeeFullName').value.trim();
  const position = document.getElementById('newEmployeePosition').value.trim();
  const role = document.getElementById('newEmployeeRole').value;
  const editId = document.getElementById('editEmployeeId').value;
  if (!name) {
    await showAlert('Введите ФИО', 'warn');
    return;
  }
  if (!position) {
    await showAlert('Введите должность', 'warn');
    return;
  }
  const db = await getDb();
  if (!db) {
    await showAlert('База данных не загружена', 'error');
    return;
  }
  try {
    if (editId) {
      const stmt = db.prepare("UPDATE employees SET name = ?, position = ?, role = ? WHERE id = ?");
      stmt.run([name, position, role, parseInt(editId)]);
      stmt.free();
    } else {
      const checkStmt = db.prepare("SELECT id FROM employees WHERE name = ? COLLATE NOCASE");
      checkStmt.bind([name]);
      let exists = false;
      if (checkStmt.step()) exists = true;
      checkStmt.free();
      if (exists) {
        await showAlert('Сотрудник с таким именем уже существует', 'warn');
        return;
      }
      const insertStmt = db.prepare("INSERT INTO employees (name, position, role, active) VALUES (?, ?, ?, 1)");
      insertStmt.run([name, position, role]);
      insertStmt.free();
    }
    await saveDb();
    closeAddEmployeeModal();
    await showAlert(editId ? 'Сотрудник обновлён' : 'Сотрудник добавлен', 'success');
    loadEmployeesTable();
    renderEmployeeGrid();
  } catch (err) {
    console.error('Ошибка сохранения сотрудника:', err);
    await showAlert('Ошибка: ' + err.message, 'error');
  }
}

async function deleteEmployee(employeeId) {
  if (!await showConfirm('Удалить сотрудника? Это действие необратимо.', {
    title: 'Удаление сотрудника',
    confirmText: 'Удалить',
    danger: true
  })) return;
  const db = await getDb();
  if (!db) return;
  try {
    const checkStmt = db.prepare("SELECT COUNT(*) FROM time_entries WHERE employee_id = ?");
    checkStmt.bind([employeeId]);
    let count = 0;
    if (checkStmt.step()) count = checkStmt.get(0);
    checkStmt.free();
    if (count > 0) {
      if (!await showConfirm('У сотрудника есть записи времени. Удалить его вместе со всеми данными?', {
        title: 'Внимание',
        confirmText: 'Удалить всё',
        danger: true
      })) return;
    }
    const tables = ['time_entries', 'absences', 'project_members', 'a1_formats', 'check_formats', 'change_formats'];
    for (const table of tables) {
      const stmt = db.prepare(`DELETE FROM ${table} WHERE employee_id = ?`);
      stmt.run([employeeId]);
      stmt.free();
    }
    const delStmt = db.prepare("DELETE FROM employees WHERE id = ?");
    delStmt.run([employeeId]);
    delStmt.free();
    await saveDb();
    await showAlert('Сотрудник удалён', 'success');
    loadEmployeesTable();
    renderEmployeeGrid();
  } catch (err) {
    console.error('Ошибка удаления:', err);
    await showAlert('Ошибка: ' + err.message, 'error');
  }
}

// ========== ПРОИЗВОДСТВЕННЫЙ КАЛЕНДАРЬ (настройки) ==========
function initCalendarSettings() {
  setupSettingsTabs();
  document.getElementById('importCalendarBtn').addEventListener('click', importCalendar);
  document.getElementById('clearCalendarBtn').addEventListener('click', clearCalendar);
}

function setupSettingsTabs() {
  const tabs = document.querySelectorAll('.settings-tab');
  const contents = {
    general: document.getElementById('settings-general'),
    calendar: document.getElementById('settings-calendar'),
    employees: document.getElementById('settings-employees'),
    about: document.getElementById('settings-about') // <-- НОВАЯ СТРОКА
  };
  tabs.forEach(tab => {
    tab.addEventListener('click', function() {
      const tabName = this.dataset.tab;
      tabs.forEach(t => {
        t.classList.remove('active', 'text-blue-600', 'border-blue-600');
        t.classList.add('text-gray-500', 'border-transparent');
      });
      this.classList.add('active', 'text-blue-600', 'border-blue-600');
      this.classList.remove('text-gray-500', 'border-transparent');
      Object.keys(contents).forEach(key => {
        contents[key].classList.toggle('hidden', key !== tabName);
      });
      if (tabName === 'employees') loadEmployeesTable();
      if (tabName === 'calendar') loadCalendarPreview();
    });
  });
}

function parseCalendarData(rows) {
  const result = [];
  let year = 2026;
  for (let i = 0; i < Math.min(5, rows.length); i++) {
    const row = rows[i];
    if (row && row[0] && typeof row[0] === 'string' && row[0].includes('ГРАФИК')) {
      const match = row[0].match(/(\d{4})/);
      if (match) year = parseInt(match[1]);
      break;
    }
  }
  const monthNames = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
    'Июль', 'Август', 'Сентябрь', 'Окторябрь', 'Ноябрь', 'Декабрь'];
  const holidays = {
    '01-01': 'Новый год', '01-02': 'Новый год', '01-03': 'Новый год', '01-04': 'Новый год',
    '01-05': 'Новый год', '01-06': 'Новый год', '01-07': 'Рождество Христово', '01-08': 'Новый год',
    '02-23': 'День защитника Отечества', '03-08': 'Международный женский день',
    '05-01': 'Праздник Весны и Труда', '05-09': 'День Победы',
    '06-12': 'День России', '11-04': 'День народного единства'
  };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length < 2) continue;
    const firstCell = String(row[0] || '').trim();
    if (!firstCell) continue;
    const monthIdx = monthNames.indexOf(firstCell);
    if (monthIdx === -1) continue;
    for (let day = 1; day <= 31; day++) {
      const cell = row[day];
      if (cell === undefined || cell === null) continue;
      const value = String(cell).trim();
      if (!value) continue;
      const dateObj = new Date(year, monthIdx, day);
      if (dateObj.getMonth() !== monthIdx) continue;
      const dateStr = `${year}-${String(monthIdx+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
      let dayType, workHours, holidayName = null;
      if (value === 'П') {
        dayType = 'holiday';
        workHours = 0;
        const key = `${String(monthIdx+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
        holidayName = holidays[key] || 'Праздник';
      } else if (value === 'В') {
        dayType = 'weekend';
        workHours = 0;
      } else {
        dayType = 'working';
        workHours = parseFloat(value) || 8;
      }
      result.push({ date: dateStr, day_type: dayType, work_hours: workHours, start_time: null, end_time: null, holiday_name: holidayName });
    }
  }
  return result;
}

async function importCalendar() {
  const resultDiv = document.getElementById('importResult');
  resultDiv.classList.add('hidden');
  resultDiv.textContent = '';
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.xlsx,.xls';
  input.onchange = async (e) => {
    if (!e.target.files.length) return;
    const file = e.target.files[0];
    const reader = new FileReader();
    reader.onload = async (event) => {
      showLoader('Импорт календаря...');
      try {
        const data = new Uint8Array(event.target.result);
        const workbook = window.XLSX.read(data, { type: 'array' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const json = window.XLSX.utils.sheet_to_json(sheet, { header: 1 });
        const parsed = parseCalendarData(json);
        if (parsed.length === 0) {
          showImportResult('Не удалось распознать данные. Проверьте формат файла.', 'error');
          hideLoader();
          return;
        }
        const db = await getDb();
        if (!db) { showImportResult('База данных не загружена', 'error'); hideLoader(); return; }
        const year = parsed[0].date ? new Date(parsed[0].date).getFullYear() : new Date().getFullYear();
        const delStmt = db.prepare("DELETE FROM work_schedule WHERE date LIKE ?");
        delStmt.run([`${year}-%`]);
        delStmt.free();
        const insertStmt = db.prepare(`INSERT INTO work_schedule (date, day_type, work_hours, start_time, end_time, holiday_name)
          VALUES (?, ?, ?, ?, ?, ?)`);
        for (const item of parsed) {
          const { date, day_type, work_hours, start_time, end_time, holiday_name } = item;
          insertStmt.run([date, day_type, work_hours, start_time || null, end_time || null, holiday_name || null]);
        }
        insertStmt.free();
        await saveDb();
        showImportResult(`✅ Импортировано ${parsed.length} записей за ${year} год.`, 'success');
        loadCalendarPreview();
        if (window.loadTimerTab) window.loadTimerTab();
      } catch (err) {
        console.error('Ошибка импорта:', err);
        showImportResult('Ошибка при чтении файла: ' + err.message, 'error');
      } finally {
        hideLoader();
      }
    };
    reader.readAsArrayBuffer(file);
  };
  input.click();
}

function showImportResult(message, type) {
  const div = document.getElementById('importResult');
  div.textContent = message;
  div.className = 'text-sm mt-2 p-2 rounded ' + (type === 'success' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700');
  div.classList.remove('hidden');
}

async function loadCalendarPreview() {
  const container = document.getElementById('calendarPreviewContainer');
  const db = await getDb();
  if (!db) {
    container.innerHTML = '<p class="text-gray-500 text-sm">База данных не загружена</p>';
    return;
  }
  const currentYear = new Date().getFullYear();
  const stmt = db.prepare("SELECT date, day_type, work_hours, holiday_name FROM work_schedule WHERE date LIKE ? ORDER BY date LIMIT 100");
  stmt.bind([`${currentYear}-%`]);
  let rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  if (rows.length === 0) {
    container.innerHTML = '<p class="text-gray-500 text-sm">Нет данных за текущий год. Импортируйте календарь.</p>';
    return;
  }
  let html = `<table class="min-w-full text-sm"><thead><tr class="bg-gray-100">
    <th class="px-2 py-1 text-left">Дата</th>
    <th class="px-2 py-1 text-left">Тип</th>
    <th class="px-2 py-1 text-left">Часы</th>
    <th class="px-2 py-1 text-left">Праздник</th>
  </tr></thead><tbody>`;
  rows.forEach(row => {
    const dateStr = row.date;
    const dayType = row.day_type;
    const workHours = row.work_hours;
    const holidayName = row.holiday_name || '';
    const typeIcon = dayType === 'holiday' ? '🎉' : dayType === 'weekend' ? '🏖️' : '💼';
    const typeLabel = dayType === 'holiday' ? 'Праздник' : dayType === 'weekend' ? 'Выходной' : 'Рабочий';
    html += `<tr><td class="px-2 py-1">${dateStr}</td><td class="px-2 py-1">${typeIcon} ${typeLabel}</td><td class="px-2 py-1">${workHours}</td><td class="px-2 py-1">${holidayName}</td></tr>`;
  });
  html += '</tbody></table>';
  if (rows.length >= 100) html += '<p class="text-xs text-gray-400 mt-1">Показаны первые 100 записей</p>';
  container.innerHTML = html;
}

async function clearCalendar() {
  if (!await showConfirm('Удалить все записи производственного календаря?', {
    title: 'Очистка',
    confirmText: 'Удалить',
    danger: true
  })) return;
  const db = await getDb();
  if (!db) return;
  showLoader('Очистка календаря...');
  try {
    db.exec('DELETE FROM work_schedule');
    await saveDb();
    showImportResult('✅ Календарь очищен', 'success');
    loadCalendarPreview();
    if (window.loadTimerTab) window.loadTimerTab();
  } catch (e) {
    await showAlert('Ошибка очистки: ' + e.message, 'error');
  } finally {
    hideLoader();
  }
}

// ========== ЗАПУСК TIMETRACKER ==========
window.launchTimeTracker = async function() {
  showLoader('Запуск TimeTracker...');
  try {
    await window.api.launchTimeTracker();
    hideLoader();
  } catch (err) {
    hideLoader();
    await showAlert('Ошибка запуска TimeTracker: ' + err.message, 'error');
  }
};

// ========== УЛУЧШЕННАЯ СИНХРОНИЗАЦИЯ (с блокировкой) ==========
async function performSync() {
  if (syncInProgress) return;
  syncInProgress = true;
  try {
    await window.api.syncTimeTracker();
    clearCalendarCache();
    clearDbCache();
    await getDb();
    const activeTab = document.querySelector('.tab-btn.active');
    if (activeTab) {
      const tabName = activeTab.dataset.tab;
      if (tabName === 'timer') {
        await loadTimerTab();
      } else {
        switchTab(tabName);
      }
    }
  } catch (err) {
    console.warn('[Sync] Ошибка синхронизации:', err);
  } finally {
    syncInProgress = false;
  }
}

window.forceSync = async function() {
  showLoader('Синхронизация с TimeTracker...');
  try {
    await window.api.syncTimeTracker();
    clearCalendarCache();
    clearDbCache();
    await getDb();
    await showAlert('Синхронизация выполнена', 'success');
    const activeTab = document.querySelector('.tab-btn.active');
    if (activeTab) {
      if (activeTab.dataset.tab === 'timer') {
        await loadTimerTab();
      } else {
        switchTab(activeTab.dataset.tab);
      }
    }
    hideLoader();
  } catch (err) {
    hideLoader();
    await showAlert('Ошибка синхронизации: ' + err.message, 'error');
  }
};

async function showDbSetupDialog() {
  return new Promise((resolve) => {
    // === Overlay ===
    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[99999]';
    overlay.style.display = 'flex';

    // === Modal ===
    const modal = document.createElement('div');
    modal.className = 'bg-white rounded-lg p-6 max-w-md w-full mx-4';
    modal.innerHTML = `
      <h3 class="text-lg font-bold mb-2">Настройка базы данных</h3>
      <p class="text-sm text-gray-700 mb-4">
        База данных не найдена или недоступна. Выберите действие:
      </p>
      <div class="space-y-3">
        <button id="dbOpenExisting" class="w-full bg-blue-500 text-white px-4 py-2 rounded hover:bg-blue-600">
          📂 Открыть существующую БД
        </button>
        <button id="dbCreateNew" class="w-full bg-green-500 text-white px-4 py-2 rounded hover:bg-green-600">
          ✨ Создать новую БД
        </button>
        <button id="dbCancel" class="w-full bg-gray-300 text-gray-700 px-4 py-2 rounded hover:bg-gray-400">
          Отмена (выйти)
        </button>
      </div>
      <div id="dbStatus" class="mt-3 text-sm text-gray-500"></div>
    `;
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    const status = overlay.querySelector('#dbStatus');

    function cleanup() {
      overlay.remove();
    }

    // === Кнопка "Отмена" ===
    const cancelBtn = overlay.querySelector('#dbCancel');
    cancelBtn.addEventListener('click', () => {
      cleanup();
      if (window.close) window.close();
    });

    // === Кнопка "Открыть существующую" ===
    const openBtn = overlay.querySelector('#dbOpenExisting');
    openBtn.addEventListener('click', async () => {
      try {
        status.textContent = 'Выберите файл базы данных...';
        const filePath = await window.api.selectDbFile();

        if (!filePath) {
          status.textContent = 'Выбор отменён';
          return;
        }

        status.textContent = 'Выбрано: ' + filePath;
        await setSettings({ dbPath: filePath });
        window.appState.settings.dbPath = filePath;
        cleanup();
        location.reload();
        resolve(filePath);
      } catch (err) {
        console.error('[DB Setup] Ошибка выбора файла:', err);
        status.textContent = 'Ошибка: ' + err.message;
      }
    });

    // === Кнопка "Создать новую" ===
        // === Кнопка "Создать новую" ===
    const createBtn = overlay.querySelector('#dbCreateNew');
    createBtn.addEventListener('click', async () => {
      try {
        // Шаг 1: выбор папки через нативный диалог
        status.textContent = 'Выберите папку для сохранения...';
        const folderPath = await window.api.selectFolder();

        if (!folderPath) {
          status.textContent = 'Выбор папки отменён';
          return;
        }

        // 🔑 КЛЮЧЕВОЕ ИСПРАВЛЕНИЕ: скрываем overlay диалога,
        // чтобы showPrompt (z-99998) был виден и кликабелен
        overlay.style.display = 'none';

        // Шаг 2: запрос имени файла через кастомный prompt
        const fileName = await showPrompt(
          'Введите имя файла базы данных:',
          'database.db',
          { title: 'Новая база данных', confirmText: 'Создать' }
        );

        if (fileName === null) {
          overlay.style.display = 'flex';
          status.textContent = 'Создание отменено';
          return;
        }

        // Возвращаем overlay для показа статуса
        overlay.style.display = 'flex';

        let name = (fileName || '').trim() || 'database.db';
        if (!name.toLowerCase().endsWith('.db') && !name.toLowerCase().endsWith('.sqlite')) {
          name += '.db';
        }

        // Шаг 3: создание БД через main process
        status.textContent = 'Создание базы данных...';
        const result = await window.api.createNewDb(folderPath, name);

        if (!result.success) {
          if (result.canceled) {
            status.textContent = 'Создание отменено';
          } else {
            status.textContent = 'Ошибка: ' + result.error;
          }
          return;
        }

        const fullPath = result.path;
        status.textContent = 'Создана БД: ' + fullPath;

        await setSettings({ dbPath: fullPath });
        window.appState.settings.dbPath = fullPath;
        cleanup();
        location.reload();
        resolve(fullPath);
      } catch (err) {
        console.error('[DB Setup] Ошибка создания БД:', err);
        overlay.style.display = 'flex';
        status.textContent = 'Ошибка: ' + err.message;
      }
    });
  });
}

// ========== ГЛАВНАЯ ИНИЦИАЛИЗАЦИЯ ==========
export async function initApp() {
  console.log('=== ИНИЦИАЛИЗАЦИЯ ПРИЛОЖЕНИЯ ===');

  // --- Глобальные обработчики ошибок (оставляем) ---
  window.onerror = function(message, source, lineno, colno, error) {
    console.error('Глобальная ошибка:', error || message);
    showAlert('Произошла ошибка: ' + (error ? error.message : String(message)), 'error');
    hideLoader();
    return true;
  };
  window.addEventListener('unhandledrejection', function(event) {
    console.error('Unhandled Promise rejection:', event.reason);
    const msg = event.reason ? (event.reason.message || String(event.reason)) : 'Неизвестная ошибка';
    showAlert('Необработанная ошибка: ' + msg, 'error');
    hideLoader();
    event.preventDefault();
  });

  // --- Загружаем настройки ---
  const settings = await getSettings();
  window.appState.settings = settings;
  if (settings.pinnedProjects) {
    window.appState.pinnedProjects = settings.pinnedProjects;
  }

  // --- ПРИВЯЗКА ОБРАБОТЧИКОВ КНОПОК (оставляем) ---
  document.getElementById('logoutBtn').addEventListener('click', handleLogout);
  document.getElementById('settingsBtn').addEventListener('click', openSettings);
  document.getElementById('closeSettingsBtn').addEventListener('click', closeSettings);
  document.getElementById('saveSettingsBtn').addEventListener('click', saveSettings);
  document.getElementById('browseDbBtn').addEventListener('click', browseDb);
  document.getElementById('browseTtBtn').addEventListener('click', browseTt);

  const addEmployeeFromAuthBtn = document.getElementById('addEmployeeFromAuthBtn');
  if (addEmployeeFromAuthBtn) {
    addEmployeeFromAuthBtn.addEventListener('click', showAddEmployeeModal);
  }
  document.getElementById('saveEmployeeBtn').addEventListener('click', saveNewEmployee);
  document.getElementById('cancelAddEmployeeBtn').addEventListener('click', closeAddEmployeeModal);

  // --- Переключение вкладок ---
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', function() {
      switchTab(this.dataset.tab);
    });
  });

  // ----------------------------------------------------------
  //  ГЛАВНАЯ ЛОГИКА ЗАГРУЗКИ – С ПЕРЕХВАТОМ ОШИБОК
  // ----------------------------------------------------------
    // ----------------------------------------------------------
  //  ГЛАВНАЯ ЛОГИКА ЗАГРУЗКИ – С ПЕРЕХВАТОМ ОШИБОК
  // ----------------------------------------------------------
  const dbPath = settings.dbPath;
  const isDbPathValid = dbPath && dbPath.trim().length > 0;

  if (!isDbPathValid) {
    console.warn('[App] Путь к БД не задан, показываем диалог настройки');
    const authModal = document.getElementById('authModal');
    if (authModal) authModal.style.display = 'none';
    await showDbSetupDialog();
    // После выбора пути страница перезагрузится, поэтому выходим
    return;
  }

  // --- Путь есть – пытаемся загрузить данные ---
  showLoader('Загрузка данных...');
  const safetyTimer = setTimeout(() => {
    console.warn('[App] Таймаут загрузки – принудительно скрываем лоадер');
    hideLoader();
  }, 10000);

  try {
    await checkEmployees();
    await ensureEmployeeHandling();
  } catch (e) {
    console.error('Ошибка загрузки данных:', e);
    hideLoader(); // на всякий случай
    const authModal = document.getElementById('authModal');
    if (authModal) authModal.style.display = 'none';
    await showAlert(
      'Не удалось загрузить базу данных:\n' + e.message +
      '\n\nВозможно, файл отсутствует или недоступен.',
      'error'
    );
    // Предлагаем настроить БД заново
    await showDbSetupDialog();
    return;
  } finally {
    clearTimeout(safetyTimer);
    hideLoader();
  }

  // --- Обработчики синхронизации (оставляем без изменений) ---
  if (window.api && window.api.onSyncImported) {
    window.api.onSyncImported(async (data) => {
      console.log('[Renderer] sync:imported', data);

      // Сбрасываем кэши
      clearCalendarCache();
      clearDbCache();

      // Перечитываем БД из main (там уже применены все операции)
      await refreshFromMain();

      // Перерисовываем активную вкладку
      const activeTab = document.querySelector('.tab-btn.active');
      if (activeTab) {
        const tabName = activeTab.dataset.tab;
        try {
          if (tabName === 'timer')      await loadTimerTab();
          else if (tabName === 'projects')  await loadProjectsTab();
          else if (tabName === 'formats')   await loadFormatsTab();
          else if (tabName === 'reports')   await loadReportsTab();
          else if (tabName === 'absences')  await loadAbsencesTab();
        } catch (e) {
          console.error('[Renderer] Ошибка перерисовки вкладки:', e);
        }
      }
    });
  }

  if (window.api && window.api.onDbConflict) {
    window.api.onDbConflict(() => {
      showAlert('База данных была изменена извне. Данные перезагружены.', 'warn');
      clearCalendarCache();
      clearDbCache();
    });
  }

  if (window.api && window.api.onNetworkStatus) {
    window.api.onNetworkStatus((status) => {
      const el = document.getElementById('networkStatus');
      if (el) {
        if (status === 'offline') {
          el.innerHTML = '<span class="status-dot bg-red-500"></span>Оффлайн';
          el.className = 'flex items-center text-sm text-red-500 ml-2 font-medium';
        } else {
          el.innerHTML = '<span class="status-dot bg-green-500"></span>Онлайн';
          el.className = 'flex items-center text-sm text-green-500 ml-2 font-medium';
        }
      }
    });
  }
  // ============================================================
  // Интеграция с TimeTracker: открыть диалог добавления проекта
  //
  // Логика:
  // - main отправляет событие open-add-project при старте с флагом
  //   или при second-instance.
  // - Функция ждёт, пока currentUser появится, и открывает диалог.
  // - Никаких флагов "pending" — просто ждём в цикле.
  // ============================================================

  // Функция открытия диалога. Сама ждёт currentUser.
  const openAddProjectDialog = async () => {
    console.log('[Renderer] openAddProjectDialog: старт');

    // Ждём, пока currentUser появится (максимум 60 сек — пока юзер выбирает)
    const startTime = Date.now();
    while (!window.appState.currentUser && (Date.now() - startTime) < 60000) {
      await new Promise(r => setTimeout(r, 300));
    }

    if (!window.appState.currentUser) {
      console.warn('[Renderer] openAddProjectDialog: пользователь так и не выбран, отмена');
      if (window.api.notifyAddProjectDialogClosed) {
        window.api.notifyAddProjectDialogClosed();
      }
      return;
    }

    console.log('[Renderer] Открытие диалога добавления проекта для', window.appState.currentUser.name);

    // Переключаемся на вкладку «Проекты»
    switchTab('projects');

    // Небольшая пауза, чтобы вкладка отрисовалась
    await new Promise(r => setTimeout(r, 500));

    try {
      await showAddProjectDialog(() => {
        console.log('[Renderer] Диалог добавления проекта закрыт');
        if (window.api.notifyAddProjectDialogClosed) {
          window.api.notifyAddProjectDialogClosed();
        }
      });
    } catch (e) {
      console.error('[Renderer] Ошибка открытия диалога добавления:', e);
      if (window.api.notifyAddProjectDialogClosed) {
        window.api.notifyAddProjectDialogClosed();
      }
    }
  };

  // Подписка на событие из main. Всегда вызываем openAddProjectDialog —
  // она сама дождётся currentUser, если его ещё нет.
  if (window.api && window.api.onOpenAddProject) {
    window.api.onOpenAddProject(() => {
      console.log('[Renderer] Получено событие open-add-project');
      openAddProjectDialog();
    });
  }
  // Фоновый интервал удален (по требованию)
  // Синхронизация происходит только при фокусе (с проверкой isModalOpen) или по кнопке.

  // --- Автообновление при фокусе (тоже без лоадера) ---
  window.addEventListener('focus', () => {
    if (window.isModalOpen) return; // Не синхронизируем, если открыто окно
    window._noLoader = true;
    performSync().finally(() => {
      window._noLoader = false;
    });
  });
  // Проверка пути к TimeTracker при входе
  if (window.appState.currentUser && !window.appState.settings.timeTrackerPath) {
    setTimeout(async () => {
      const filePath = await window.api.selectExe();
      if (filePath) {
        await setSettings({ timeTrackerPath: filePath });
        window.appState.settings.timeTrackerPath = filePath;
        await showAlert('Путь к TimeTracker сохранён', 'success');
      }
    }, 1000);
  }

  console.log('✅ Приложение инициализировано');
}