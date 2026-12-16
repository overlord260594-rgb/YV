// src/modules/absences/index.js
// Модуль «Отсутствия» – переписан на ES-модули
import { getDb, saveDb } from '../../core/db.js';
import { showAlert, showConfirm, showToast } from '../../ui/modal.js';
import { showLoader, hideLoader } from '../../ui/loader.js';
import { padZero, dateStr, daysInMonth, projRows, getMonthName } from '../../core/utils.js';
import { ABSENCE_TYPES, ABSENCE_COLORS, ABSENCE_SHORT, MONTH_NAMES, MONTH_SHORT } from '../../core/constants.js';

let absYear = null;
let absMonth = null;
let absMode = 'year'; // 'year' или 'month'

function absDateStr(y, m, d) { return dateStr(y, m, d); }

// Улучшенный расчёт часов отсутствия
async function calculateAbsenceHours(startDate, endDate, specifiedHours) {
  if (specifiedHours && specifiedHours > 0) return specifiedHours;
  const db = await getDb();
  const start = new Date(startDate);
  const end = new Date(endDate);
  let totalHours = 0;
  const cur = new Date(start);
  while (cur <= end) {
    const ds = absDateStr(cur.getFullYear(), cur.getMonth() + 1, cur.getDate());
    let dayHours = 8;
    if (db) {
      const stmt = db.prepare("SELECT work_hours, day_type FROM work_schedule WHERE date = ?");
      stmt.bind([ds]);
      if (stmt.step()) {
        const row = stmt.getAsObject();
        if (row.day_type === 'weekend' || row.day_type === 'holiday') {
          dayHours = 0;
        } else {
          dayHours = row.work_hours || 8;
        }
      } else {
        const dow = cur.getDay();
        if (dow === 0 || dow === 6) dayHours = 0;
      }
      stmt.free();
    } else {
      const dow = cur.getDay();
      if (dow === 0 || dow === 6) dayHours = 0;
    }
    totalHours += dayHours;
    cur.setDate(cur.getDate() + 1);
  }
  return totalHours;
}

async function renderAbsencesList() {
  const db = await getDb();
  const box = document.getElementById('absencesListContainer');
  if (!db || !box) return;
  const empId = window.appState.currentUser.id;
  const isManager = window.appState.currentUser.role === 'manager';
  
  let sql = `SELECT a.id, e.name, a.absence_type, a.start_date, a.end_date, a.hours FROM absences a LEFT JOIN employees e ON e.id = a.employee_id`;
  let params = [];
  if (!isManager) {
    sql += ` WHERE a.employee_id = ?`;
    params.push(empId);
  }
  sql += ` ORDER BY a.start_date DESC`;
  
  const rows = projRows(db, sql, params);
  if (rows.length === 0) {
    box.innerHTML = '<p class="text-gray-500 text-sm">Отсутствий пока нет</p>';
    return;
  }
  
  let html = `<table class="min-w-full text-sm">
    <thead>
      <tr class="bg-gray-100">
        <th class="border p-2 text-left">Сотрудник</th>
        <th class="border p-2 text-left">Тип</th>
        <th class="border p-2">Начало</th>
        <th class="border p-2">Конец</th>
        <th class="border p-2">Дней</th>
        <th class="border p-2">Часов</th>
        <th class="border p-2">Действия</th>
      </tr>
    </thead>
    <tbody>`;
  
  for (const row of rows) {
    const id = row.id;
    const empName = row.name || '';
    const type = row.absence_type;
    const startDate = row.start_date;
    const endDate = row.end_date;
    const hours = row.hours;
    const start = new Date(startDate);
    const end = new Date(endDate);
    const diffTime = Math.abs(end - start);
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
    const totalHours = hours ? hours : await calculateAbsenceHours(startDate, endDate, null);
    const hoursDisplay = hours !== null ? totalHours : totalHours + ' (по графику)';
    
    html += `<tr>
      <td class="border p-2">${empName}</td>
      <td class="border p-2"><span class="inline-block w-3 h-3 rounded mr-1" style="background:${ABSENCE_COLORS[type] || '#999'}"></span>${type}</td>
      <td class="border p-2 text-center">${startDate}</td>
      <td class="border p-2 text-center">${endDate}</td>
      <td class="border p-2 text-center">${diffDays}</td>
      <td class="border p-2 text-center">${hoursDisplay}</td>
      <td class="border p-2 text-center">
        <button class="text-blue-500 hover:text-blue-700 abs-edit-btn mr-2" data-id="${id}">✏️</button>
        <button class="text-red-500 hover:text-red-700 abs-delete-btn" data-id="${id}">🗑️</button>
      </td>
    </tr>`;
  }
  
  html += '</tbody></table>';
  box.innerHTML = html;
  
  box.querySelectorAll('.abs-delete-btn').forEach(b => {
    b.addEventListener('click', async () => {
      const id = parseInt(b.dataset.id);
      if (!await showConfirm('Удалить отсутствие?', { title: 'Удаление', confirmText: 'Удалить', danger: true })) return;
      const db = await getDb();
      if (!db) return;
      const delStmt = db.prepare("DELETE FROM absences WHERE id = ?");
      delStmt.run([id]);
      delStmt.free();
      await saveDb();
      renderAbsencesList();
      renderAbsencesCalendar();
      if (window.loadTimerTab) window.loadTimerTab();
    });
  });
  
  box.querySelectorAll('.abs-edit-btn').forEach(b => {
    b.addEventListener('click', () => {
      const id = parseInt(b.dataset.id);
      openAbsenceDialog(id);
    });
  });
}

function buildYearTable(employees, byEmp) {
  const today = new Date();
  const todayInYear = today.getFullYear() === absYear;
  let html = '<table class="calendar-table w-full border-collapse text-sm" style="table-layout:fixed;">';
  html += '<thead><tr><th class="border p-2 bg-gray-100 sticky left-0 z-10" style="min-width:140px; width:140px;">Сотрудник</th>';
  for (let m = 1; m <= 12; m++) html += '<th class="border p-1 bg-gray-100">' + MONTH_SHORT[m - 1] + '</th>';
  html += '</tr></thead><tbody>';
  
  employees.forEach(e => {
    const empId = e.id;
    const absences = byEmp[empId] || [];
    html += '<tr><td class="border p-2 bg-white sticky left-0 z-10 font-medium" style="width:140px;">' + e.name + '</td>';
    for (let m = 1; m <= 12; m++) {
      const daysInMonthVal = daysInMonth(absYear, m);
      let barsHtml = '';
      absences.forEach(a => {
        const aStart = new Date(a.start + 'T00:00:00');
        const aEnd = new Date(a.end + 'T23:59:59');
        const mStart = new Date(absYear, m - 1, 1);
        const mEnd = new Date(absYear, m, 0, 23, 59, 59);
        const overlapStart = aStart > mStart ? aStart : mStart;
        const overlapEnd = aEnd < mEnd ? aEnd : mEnd;
        if (overlapStart > overlapEnd) return;
        const startDay = overlapStart.getDate();
        const endDay = overlapEnd.getDate();
        const left = ((startDay - 1) / daysInMonthVal) * 100;
        const width = ((endDay - startDay + 1) / daysInMonthVal) * 100;
        const color = ABSENCE_COLORS[a.type] || '#999';
        barsHtml += '<div class="absence-bar absence-clickable absolute rounded cursor-pointer hover:brightness-110 transition-all" ' +
          'style="left:' + left.toFixed(2) + '%; width:' + width.toFixed(2) + '%; background-color:' + color + '; top:25%; height:50%; min-width:2px;" ' +
          'data-id="' + a.id + '" title="' + a.type + ': ' + a.start + ' — ' + a.end + '"></div>';
      });
      
      let todayLine = '';
      if (todayInYear && today.getMonth() + 1 === m) {
        const todayLeft = ((today.getDate() - 1) / daysInMonthVal) * 100;
        const todayWidth = (1 / daysInMonthVal) * 100;
        todayLine = '<div class="absolute top-0 bottom-0 pointer-events-none" style="left:' + todayLeft.toFixed(2) + '%; width:' + todayWidth.toFixed(2) + '%; border-left:2px solid #111; z-index:5;"></div>';
      }
      html += '<td class="border p-0 relative" style="height:40px;">' + barsHtml + todayLine + '</td>';
    }
    html += '</tr>';
  });
  
  html += '</tbody></table>';
  return html;
}

function buildMonthTable(employees, byEmp) {
  const days = daysInMonth(absYear, absMonth);
  const today = new Date();
  const todayStr = absDateStr(today.getFullYear(), today.getMonth() + 1, today.getDate());
  let html = '<table class="calendar-table w-full border-collapse text-xs">';
  html += '<thead><tr><th class="border p-1 bg-gray-100 sticky left-0" style="min-width:140px;">Сотрудник</th>';
  for (let d = 1; d <= days; d++) {
    const ds = absDateStr(absYear, absMonth, d);
    html += '<th class="border p-1 text-center ' + (ds === todayStr ? 'bg-yellow-100' : 'bg-gray-100') + '">' + d + '</th>';
  }
  html += '</tr></thead><tbody>';
  
  employees.forEach(e => {
    const empId = e.id;
    const absences = byEmp[empId] || [];
    html += '<tr><td class="border p-1 bg-white sticky left-0">' + e.name + '</td>';
    for (let d = 1; d <= days; d++) {
      const ds = absDateStr(absYear, absMonth, d);
      const covering = absences.find(a => ds >= a.start && ds <= a.end);
      if (covering) {
        html += '<td class="absence-clickable border p-1 text-center text-white cursor-pointer" style="background:' + ABSENCE_COLORS[covering.type] + '" data-id="' + covering.id + '" title="' + covering.type + '">' + ABSENCE_SHORT[covering.type] + '</td>';
      } else {
        const dow = new Date(absYear, absMonth - 1, d).getDay();
        html += '<td class="border p-1" style="' + ((dow === 0 || dow === 6) ? 'background:#eeeeee;' : '') + '"></td>';
      }
    }
    html += '</tr>';
  });
  
  html += '</tbody></table>';
  return html;
}

async function renderAbsencesCalendar() {
  const db = await getDb();
  const box = document.getElementById('absencesCalendarContainer');
  if (!db || !box) return;
  const mBtn = document.getElementById('absModeMonthBtn');
  const yBtn = document.getElementById('absModeYearBtn');
  if (mBtn && yBtn) {
    mBtn.className = 'px-2 py-1 rounded ml-2 ' + (absMode === 'month' ? 'bg-blue-500 text-white' : 'bg-gray-200');
    yBtn.className = 'px-2 py-1 rounded ' + (absMode === 'year' ? 'bg-blue-500 text-white' : 'bg-gray-200');
  }
  document.getElementById('absPeriodLabel').textContent = absMode === 'month' ? (MONTH_NAMES[absMonth - 1] + ' ' + absYear) : String(absYear);
  
  const empStmt = db.prepare("SELECT id, name FROM employees WHERE active = 1 ORDER BY name");
  empStmt.bind([]);
  const employees = [];
  while (empStmt.step()) {
    employees.push(empStmt.getAsObject());
  }
  empStmt.free();
  
  if (employees.length === 0) {
    box.innerHTML = '<p class="text-gray-500 text-sm">Нет сотрудников</p>';
    return;
  }
  
  const yStart = absYear + '-01-01';
  const yEnd = absYear + '-12-31';
  const absStmt = db.prepare("SELECT id, employee_id, absence_type, start_date, end_date FROM absences WHERE start_date <= ? AND end_date >= ?");
  absStmt.bind([yEnd, yStart]);
  const absences = [];
  while (absStmt.step()) {
    absences.push(absStmt.getAsObject());
  }
  absStmt.free();
  
  const byEmp = {};
  absences.forEach(a => {
    const empId = a.employee_id;
    if (!byEmp[empId]) byEmp[empId] = [];
    byEmp[empId].push({ id: a.id, type: a.absence_type, start: a.start_date, end: a.end_date });
  });
  
  if (absMode === 'year') box.innerHTML = buildYearTable(employees, byEmp);
  else box.innerHTML = buildMonthTable(employees, byEmp);
  
  box.querySelectorAll('.absence-clickable').forEach(el => {
    el.addEventListener('click', () => {
      const id = parseInt(el.dataset.id);
      if (id) openAbsenceDialog(id);
    });
  });
}

async function openAbsenceDialog(absenceId = null) {
  const db = await getDb();
  if (!db) return;
  const isManager = window.appState.currentUser.role === 'manager';
  let existingData = null;
  if (absenceId) {
    const stmt = db.prepare("SELECT * FROM absences WHERE id = ?");
    stmt.bind([absenceId]);
    if (stmt.step()) {
      existingData = stmt.getAsObject();
    }
    stmt.free();
  }
  
  let empOptions = '';
  if (isManager) {
    const empStmt = db.prepare("SELECT id, name FROM employees WHERE active = 1 ORDER BY name");
    empStmt.bind([]);
    while (empStmt.step()) {
      const row = empStmt.getAsObject();
      const selected = (existingData && existingData.employee_id === row.id) ? ' selected' : '';
      empOptions += `<option value="${row.id}"${selected}>${row.name}</option>`;
    }
    empStmt.free();
  }
  
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50';
  modal.innerHTML =  `<div class="bg-white rounded-lg p-6 w-96">
    <h3 class="text-lg font-bold mb-2">${absenceId ? 'Редактировать отсутствие' : 'Добавить отсутствие'}</h3>
    ${isManager ? `<div class="mb-3">
      <label class="block text-sm font-medium">Сотрудник</label>
      <select id="absEmployee" class="w-full border rounded p-2">${empOptions}</select>
    </div>` : ''}
    <div class="mb-3">
      <label class="block text-sm font-medium">Тип отсутствия</label>
      <select id="absType" class="w-full border rounded p-2">
        ${ABSENCE_TYPES.map(t => `<option value="${t}"${(existingData && existingData.absence_type === t) ? ' selected' : ''}>${t}</option>`).join('')}
      </select>
    </div>
    <div class="mb-3 grid grid-cols-2 gap-2">
      <div>
        <label class="block text-sm font-medium">Начало</label>
        <input id="absStart" type="date" value="${existingData ? existingData.start_date : new Date().toISOString().slice(0, 10)}" class="w-full border rounded p-2">
      </div>
      <div>
        <label class="block text-sm font-medium">Конец</label>
        <input id="absEnd" type="date" value="${existingData ? existingData.end_date : new Date().toISOString().slice(0, 10)}" class="w-full border rounded p-2">
      </div>
    </div>
    <div class="mb-3">
      <label class="block text-sm font-medium">Часы (необязательно, если не весь день)</label>
      <input id="absHours" type="number" step="0.5" min="0" max="24" value="${existingData && existingData.hours ? existingData.hours : ''}" class="w-full border rounded p-2" placeholder="Например: 4">
    </div>
    <div class="flex justify-end space-x-2">
      <button id="absCancel" class="bg-gray-300 px-4 py-2 rounded">Отмена</button>
      <button id="absSave" class="bg-blue-500 text-white px-4 py-2 rounded">${absenceId ? 'Сохранить' : 'Добавить'}</button>
    </div>
  </div>`;

  // 🔑 ИСПРАВЛЕНИЕ: оборачиваем remove() для сброса флага
  const _originalRemove = modal.remove.bind(modal);
  modal.remove = () => {
    window.isModalOpen = false;
    _originalRemove();
  };

  document.body.appendChild(modal);
  window.isModalOpen = true;  // 🔑 Ставим флаг

  modal.querySelector('#absCancel').addEventListener('click', () => modal.remove());
  modal.querySelector('#absSave').addEventListener('click', async () => {
    const empId = isManager ? modal.querySelector('#absEmployee').value : window.appState.currentUser.id;
    const type = modal.querySelector('#absType').value;
    const start = modal.querySelector('#absStart').value;
    const end = modal.querySelector('#absEnd').value;
    
    if (!start || !end) {
      await showAlert('Выберите даты', 'warn');
      return;
    }
    if (start > end) {
      await showAlert('Дата начала не может быть позже даты окончания', 'warn');
      return;
    }
    
    let hoursVal = modal.querySelector('#absHours').value.trim();
    let hours = null;
    if (hoursVal !== '') {
      hours = parseFloat(hoursVal);
      if (isNaN(hours) || hours < 0) {
        await showAlert('Введите корректное количество часов (положительное число)', 'warn');
        return;
      }
      if (hours > 24) {
        await showAlert('Часы не могут превышать 24 в день', 'warn');
        return;
      }
    }
    
    if (absenceId) {
      const updStmt = db.prepare("UPDATE absences SET employee_id = ?, absence_type = ?, start_date = ?, end_date = ?, hours = ? WHERE id = ?");
      updStmt.run([parseInt(empId), type, start, end, hours, absenceId]);
      updStmt.free();
    } else {
      const insStmt = db.prepare("INSERT INTO absences (employee_id, absence_type, start_date, end_date, hours) VALUES (?, ?, ?, ?, ?)");
      insStmt.run([parseInt(empId), type, start, end, hours]);
      insStmt.free();
    }
    
    await saveDb();
    modal.remove();
    renderAbsencesList();
    renderAbsencesCalendar();
    if (window.loadTimerTab) window.loadTimerTab();
  });
}

export async function loadAbsencesTab() {
  const container = document.getElementById('absencesContent');
  if (!absYear) {
    const n = new Date();
    absYear = n.getFullYear();
    absMonth = n.getMonth() + 1;
  }
  
  container.innerHTML = `<div class="flex items-center justify-between mb-4">
    <h2 class="text-xl font-semibold">Отсутствия</h2>
    <button id="addAbsenceTabBtn" class="bg-blue-500 text-white px-4 py-2 rounded hover:bg-blue-600">➕ Добавить отсутствие</button>
  </div>
  <div class="bg-white rounded shadow p-4 mb-4">
    <h3 class="font-semibold mb-2">Список отсутствий</h3>
    <div id="absencesListContainer">Загрузка...</div>
  </div>
  <div class="bg-white rounded shadow p-4">
    <div class="flex items-center justify-between mb-2 flex-wrap gap-2">
      <h3 class="font-semibold">Календарь по сотрудникам</h3>
      <div class="flex items-center space-x-1">
        <button id="absPrevBtn" class="px-2 py-1 bg-gray-200 rounded hover:bg-gray-300">◀</button>
        <span id="absPeriodLabel" class="font-medium px-2"></span>
        <button id="absNextBtn" class="px-2 py-1 bg-gray-200 rounded hover:bg-gray-300">▶</button>
        <button id="absTodayBtn" class="px-2 py-1 bg-blue-500 text-white rounded hover:bg-blue-600 ml-2">Сегодня</button>
        <button id="absModeMonthBtn" class="px-2 py-1 rounded ml-2 bg-gray-200">Месяц</button>
        <button id="absModeYearBtn" class="px-2 py-1 rounded bg-gray-200">Год</button>
      </div>
    </div>
    <div class="mb-2 text-xs">
      ${ABSENCE_TYPES.map(t => '<span class="inline-flex items-center mr-3"><span class="inline-block w-3 h-3 mr-1 rounded" style="background:' + ABSENCE_COLORS[t] + '"></span>' + t + '</span>').join('')}
      <span class="inline-flex items-center mr-3"><span class="inline-block w-3 h-3 mr-1 rounded" style="background:#eeeeee;border:1px solid #ccc;"></span>Выходной</span>
    </div>
    <div id="absencesCalendarContainer" class="overflow-x-auto"></div>
  </div>`;
  
  document.getElementById('addAbsenceTabBtn').addEventListener('click', () => openAbsenceDialog());
  
  document.getElementById('absPrevBtn').addEventListener('click', () => {
    if (absMode === 'month') {
      absMonth--;
      if (absMonth < 1) {
        absMonth = 12;
        absYear--;
      }
    } else {
      absYear--;
    }
    renderAbsencesCalendar();
  });
  
  document.getElementById('absNextBtn').addEventListener('click', () => {
    if (absMode === 'month') {
      absMonth++;
      if (absMonth > 12) {
        absMonth = 1;
        absYear++;
      }
    } else {
      absYear++;
    }
    renderAbsencesCalendar();
  });
  
  document.getElementById('absTodayBtn').addEventListener('click', () => {
    const n = new Date();
    absYear = n.getFullYear();
    absMonth = n.getMonth() + 1;
    renderAbsencesCalendar();
  });
  
  document.getElementById('absModeMonthBtn').addEventListener('click', () => {
    absMode = 'month';
    renderAbsencesCalendar();
  });
  
  document.getElementById('absModeYearBtn').addEventListener('click', () => {
    absMode = 'year';
    renderAbsencesCalendar();
  });
  
  await renderAbsencesList();
  await renderAbsencesCalendar();
}