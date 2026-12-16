// src/modules/calendar/dialogs.js
import { getDb, saveDb } from '../../core/db.js';
import { showAlert, showConfirm } from '../../ui/modal.js';
import { getCurrentUser } from '../../core/auth.js';
import { getAvailableProjects, getCache, setCache } from './data.js';
import { renderCalendar } from './index.js';
import { safeNumber } from '../../core/utils.js'; // <-- ДОБАВЛЕНА ЭТА СТРОКА

let workCategoryColors = {};
let workCategoryNames = {};

export function setCategoryData(colors, names) {
  workCategoryColors = colors;
  workCategoryNames = names;
}

export async function openEditDialog(projectId, dateStr, isAbsence, isNonWork) {
  const db = await getDb();
  if (!db) { await showAlert('База данных не загружена', 'error'); return; }

  const user = getCurrentUser();
  if (!user) { await showAlert('Пользователь не выбран', 'error'); return; }

  const catStmt = db.prepare("SELECT id, name, is_frequent FROM work_categories WHERE is_active = 1 ORDER BY is_frequent DESC, sort_order");
  catStmt.bind([]);
  const allCategories = [];
  while (catStmt.step()) {
    const row = catStmt.getAsObject();
    allCategories.push({ id: row.id, name: row.name, is_frequent: row.is_frequent });
  }
  catStmt.free();

  const allProjects = getAvailableProjects(db, user.id);
  const projects = allProjects.map(p => [p.id, p.name]);

  let existing = {};
  if (projectId) {
    const existStmt = db.prepare(`SELECT work_category_id, 
      (julianday(end_time_utc) - julianday(start_time_utc)) * 24 as hours, note 
      FROM time_entries 
      WHERE employee_id = ? AND project_id = ? AND COALESCE(entry_date, SUBSTR(start_time_utc, 1, 10)) = ? AND end_time_utc IS NOT NULL`);
    existStmt.bind([user.id, projectId, dateStr]);
    while (existStmt.step()) {
      const row = existStmt.getAsObject();
      const catId = row.work_category_id;
      
      if (!existing[catId]) {
        existing[catId] = { hours: 0, note: '' };
      }
      existing[catId].hours += safeNumber(row.hours);
      
      if (row.note) {
        existing[catId].note = existing[catId].note
          ? `${existing[catId].note}; ${row.note}`
          : row.note;
      }
    }
    existStmt.free();
  }

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50';
  modal.innerHTML = `
    <div class="bg-white rounded-lg p-6 w-[550px] max-h-[90vh] overflow-y-auto">
      <h3 class="text-lg font-bold mb-2">Редактирование времени</h3>
      <p class="text-sm mb-2">Дата: ${dateStr}</p>
      ${isAbsence ? '<p class="text-sm text-red-500 mb-2">⚠️ В этот день отмечено отсутствие. Вы можете добавить часы, но они будут перекрывать отсутствие.</p>' : ''}
      ${isNonWork ? '<p class="text-sm text-orange-500 mb-2">📅 Это выходной/праздничный день. Часы будут учтены как работа в нерабочее время.</p>' : ''}

      <div class="mb-3">
        <label class="block text-sm font-medium mb-1">Проект</label>
        <select id="editProjectSelect" class="w-full border rounded px-2 py-1">
          ${projects.map(p => `<option value="${p[0]}" ${p[0] === projectId ? 'selected' : ''}>${p[1]}</option>`).join('')}
        </select>
      </div>

      <div id="categoriesContainer"></div>

      <div class="mt-4 flex justify-between items-center">
        <button id="clearDayBtn" class="text-red-500 hover:text-red-700 text-sm">Очистить день</button>
        <div class="space-x-2">
          <button id="saveTimeBtn" class="bg-blue-500 text-white px-4 py-2 rounded hover:bg-blue-600">Сохранить</button>
          <button id="cancelTimeBtn" class="bg-gray-300 px-4 py-2 rounded hover:bg-gray-400">Отмена</button>
        </div>
      </div>
    </div>
  `;
  
  const _originalRemove = modal.remove.bind(modal);
  modal.remove = () => {
    window.isModalOpen = false;
    _originalRemove();
  };
  
  document.body.appendChild(modal);
  window.isModalOpen = true;

  function renderCategories(selectedProjectId, existingHoursData) {
    const container = modal.querySelector('#categoriesContainer');
    if (!container) return;

    let filteredCategories = allCategories;
    if (selectedProjectId == 5) {
      filteredCategories = allCategories.filter(c => c.id === 11);
    } else if (selectedProjectId == 6) {
      filteredCategories = allCategories.filter(c => c.id === 7);
    }

    const frequent = filteredCategories.filter(c => c.is_frequent === 1);
    const other = filteredCategories.filter(c => c.is_frequent === 0);

    let html = '';
    if (frequent.length) {
      html += '<div class="mt-3"><div class="text-sm font-semibold text-gray-600 border-b mb-2">ЧАСТЫЕ</div>';
      frequent.forEach(cat => {
        const val = existingHoursData[cat.id] ? existingHoursData[cat.id].hours : 0;
        const comment = existingHoursData[cat.id] ? existingHoursData[cat.id].note : '';
        const color = workCategoryColors[cat.id] || '#CCCCCC';
        html += `
          <div class="flex items-center space-x-2 mb-1">
            <label class="w-1/3 text-sm" style="color:${color}; font-weight:500;">${cat.name}</label>
            <input type="text" inputmode="decimal" value="${val > 0 ? val.toFixed(1) : '0.0'}" class="w-1/4 border rounded px-2 py-1 text-sm hours-input" data-cat="${cat.id}" placeholder="0.0">
            <input type="text" placeholder="Комментарий" value="${comment}" class="flex-1 border rounded px-2 py-1 text-sm" data-cat-comment="${cat.id}">
          </div>
        `;
      });
      html += '</div>';
    }
    if (other.length) {
      html += '<div class="mt-3"><div class="text-sm font-semibold text-gray-600 border-b mb-2">ДРУГИЕ</div>';
      other.forEach(cat => {
        const val = existingHoursData[cat.id] ? existingHoursData[cat.id].hours : 0;
        const comment = existingHoursData[cat.id] ? existingHoursData[cat.id].note : '';
        const color = workCategoryColors[cat.id] || '#CCCCCC';
        html += `
          <div class="flex items-center space-x-2 mb-1">
            <label class="w-1/3 text-sm" style="color:${color}; font-weight:500;">${cat.name}</label>
            <input type="text" inputmode="decimal" value="${val > 0 ? val.toFixed(1) : '0.0'}" class="w-1/4 border rounded px-2 py-1 text-sm hours-input" data-cat="${cat.id}" placeholder="0.0">
            <input type="text" placeholder="Комментарий" value="${comment}" class="flex-1 border rounded px-2 py-1 text-sm" data-cat-comment="${cat.id}">
          </div>
        `;
      });
      html += '</div>';
    }
    container.innerHTML = html;

    container.querySelectorAll('.hours-input').forEach(inp => {
      inp.addEventListener('input', function() {
        let val = this.value.replace(',', '.');
        val = val.replace(/[^\d.]/g, '');
        if (val.startsWith('-')) val = val.substring(1);
        const parts = val.split('.');
        if (parts.length > 2) {
          val = parts[0] + '.' + parts.slice(1).join('');
        }
        this.value = val;
      });
      inp.addEventListener('blur', function() {
        const num = parseFloat(this.value);
        if (!isNaN(num) && num >= 0) {
          this.value = num.toFixed(1);
        } else {
          this.value = '0.0';
        }
      });
    });
  }

  renderCategories(projectId || 0, existing);

  const projectSelect = modal.querySelector('#editProjectSelect');
  if (projectSelect) {
    projectSelect.addEventListener('change', function() {
      const newProjectId = parseInt(this.value);
      const inputs = modal.querySelectorAll('.hours-input');
      const currentHours = {};
      inputs.forEach(inp => {
        const catId = parseInt(inp.dataset.cat);
        const val = parseFloat(inp.value.replace(',', '.')) || 0;
        currentHours[catId] = val;
      });
      const comments = modal.querySelectorAll('input[type="text"][data-cat-comment]');
      comments.forEach(inp => {
        const catId = parseInt(inp.dataset.catComment);
        const note = inp.value.trim();
        if (!currentHours[catId]) currentHours[catId] = 0;
        existing[catId] = { hours: currentHours[catId] || 0, note: note || '' };
      });
      renderCategories(newProjectId, existing);
    });
  }

  modal.querySelector('#clearDayBtn').addEventListener('click', async () => {
    const projId = modal.querySelector('#editProjectSelect').value;
    if (!projId) { await showAlert('Выберите проект', 'warn'); return; }
    if (await showConfirm('Удалить все часы за этот день по выбранному проекту?', {
      title: 'Очистка дня',
      confirmText: 'Удалить',
      danger: true
    })) {
      const delStmt = db.prepare(`DELETE FROM time_entries WHERE employee_id = ? AND project_id = ? AND (entry_date = ? OR (entry_date IS NULL AND SUBSTR(start_time_utc, 1, 10) = ?))`);
      delStmt.run([user.id, parseInt(projId), dateStr, dateStr]);
      delStmt.free();
      await saveDb();
      const cache = getCache();
      setCache({ projects: null, entries: null, absences: null, workSchedule: null, year: null, month: null });
      modal.remove();
      renderCalendar();
    }
  });

  modal.querySelector('#cancelTimeBtn').addEventListener('click', () => modal.remove());

  modal.querySelector('#saveTimeBtn').addEventListener('click', async () => {
    const projId = modal.querySelector('#editProjectSelect').value;
    if (!projId) { await showAlert('Выберите проект', 'warn'); return; }

    const inputs = modal.querySelectorAll('.hours-input');
    const comments = modal.querySelectorAll('input[type="text"][data-cat-comment]');
    const hoursData = {};
    const commentData = {};

    inputs.forEach(inp => {
      const catId = parseInt(inp.dataset.cat);
      const val = parseFloat(inp.value.replace(',', '.')) || 0;
      hoursData[catId] = val;
    });

    comments.forEach(inp => {
      const catId = parseInt(inp.dataset.catComment);
      commentData[catId] = inp.value.trim();
    });

    let hasPositive = false;
    for (const catId in hoursData) {
      if (hoursData[catId] > 0) hasPositive = true;
    }
    if (!hasPositive) {
      await showAlert('Добавьте хотя бы один положительный час работы', 'warn');
      return;
    }

    const projIdNum = parseInt(projId);
    const isInternal = [5, 6].includes(projIdNum);
    if (!isInternal) {
      const isMember = await window.api.isProjectMember(projIdNum, user.id);
      if (!isMember) {
        await window.api.addProjectMember(projIdNum, user.id);
        console.log('[Timer] Добавлен сотрудник в project_members для проекта', projId);
      }
    }

    // Стадий больше нет — просто добавляем/обновляем участника проекта
    if (!isInternal) {
      const isMember = await window.api.isProjectMember(projIdNum, user.id);
      if (!isMember) {
        await window.api.addProjectMember(projIdNum, user.id);
      }
    }

    // Удаляем старые записи за день (с учетом возможного NULL в entry_date)
    const delStmt = db.prepare(`DELETE FROM time_entries WHERE employee_id = ? AND project_id = ? AND COALESCE(entry_date, SUBSTR(start_time_utc, 1, 10)) = ?`);
    delStmt.run([user.id, projIdNum, dateStr]);
    delStmt.free();

    const insertStmt = db.prepare(`INSERT INTO time_entries 
      (employee_id, project_id, work_category_id, start_time_utc, end_time_utc, entry_date, note)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);

    // ⚠️ ВАЖНО: у каждой категории должен быть СВОЙ уникальный start_time_utc,
    // иначе sync-queue при применении операций «склеит» их по ключу
    // (employee_id, start_time_utc) и сохранит только последнюю.
    let cumulativeHours = 0;

    for (const catId in hoursData) {
      const hours = hoursData[catId];
      if (hours > 0) {
        const baseDate = new Date(`${dateStr}T00:00:00`);
        const startDateTime = new Date(baseDate.getTime() + cumulativeHours * 3600000);
        const endDateTime = new Date(startDateTime.getTime() + hours * 3600000);

        const startUtc = startDateTime.toISOString();
        const endUtc = endDateTime.toISOString();
        const note = commentData[catId] || '';

        insertStmt.run([user.id, projIdNum, parseInt(catId), startUtc, endUtc, dateStr, note]);

        cumulativeHours += hours;   // следующая категория начнётся ровно там, где закончилась эта
      }
    }
    insertStmt.free();

    await saveDb();
    setCache({ projects: null, entries: null, absences: null, workSchedule: null, year: null, month: null });
    modal.remove();
    renderCalendar();
  });
}

export async function openAddAbsenceDialog() {
  const user = getCurrentUser();
  if (!user) { await showAlert('Пользователь не выбран', 'error'); return; }

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50';
  modal.innerHTML = `<div class="bg-white rounded-lg p-6 w-96">
    <h3 class="text-lg font-bold mb-2">Добавить отсутствие</h3>
    <div class="space-y-3">
      <div>
        <label class="block text-sm font-medium">Тип отсутствия</label>
        <select id="absenceTypeSelect" class="w-full border rounded px-2 py-1">
          <option value="Отпуск">Отпуск</option>
          <option value="Больничный">Больничный</option>
          <option value="Отпуск без сохранения ЗП">Отпуск без сохранения ЗП</option>
          <option value="Прочие отсутствия">Прочие отсутствия</option>
        </select>
      </div>
      <div>
        <label class="block text-sm font-medium">Дата начала</label>
        <input id="absenceStartDate" type="date" class="w-full border rounded px-2 py-1">
      </div>
      <div>
        <label class="block text-sm font-medium">Дата окончания</label>
        <input id="absenceEndDate" type="date" class="w-full border rounded px-2 py-1">
      </div>
      <div id="absenceHoursWrapper" style="display:none;">
        <label class="block text-sm font-medium">Часы (для отпуска без сохранения ЗП)</label>
        <input id="absenceHours" type="number" step="0.5" min="0.5" max="8.25" value="8" class="w-full border rounded px-2 py-1">
      </div>
    </div>
    <div class="mt-4 flex justify-end space-x-2">
      <button id="saveAbsenceBtn" class="bg-blue-500 text-white px-4 py-2 rounded hover:bg-blue-600">Добавить</button>
      <button id="cancelAbsenceBtn" class="bg-gray-300 px-4 py-2 rounded hover:bg-gray-400">Отмена</button>
    </div>
  </div>`;
  
  const _originalRemove = modal.remove.bind(modal);
  modal.remove = () => {
    window.isModalOpen = false;
    _originalRemove();
  };
  
  document.body.appendChild(modal);
  window.isModalOpen = true;
  
  const today = new Date();
  modal.querySelector('#absenceStartDate').value = today.toISOString().slice(0, 10);
  modal.querySelector('#absenceEndDate').value = today.toISOString().slice(0, 10);

  modal.querySelector('#absenceTypeSelect').addEventListener('change', function() {
    const wrapper = modal.querySelector('#absenceHoursWrapper');
    if (this.value === 'Отпуск без сохранения ЗП') {
      wrapper.style.display = 'block';
    } else {
      wrapper.style.display = 'none';
    }
  });

  modal.querySelector('#cancelAbsenceBtn').addEventListener('click', () => modal.remove());

  modal.querySelector('#saveAbsenceBtn').addEventListener('click', async () => {
    const type = modal.querySelector('#absenceTypeSelect').value;
    const start = modal.querySelector('#absenceStartDate').value;
    const end = modal.querySelector('#absenceEndDate').value;
    if (!start || !end) {
      await showAlert('Выберите даты', 'warn');
      return;
    }
    if (start > end) {
      await showAlert('Дата начала не может быть позже даты окончания', 'warn');
      return;
    }
    let hours = null;
    if (type === 'Отпуск без сохранения ЗП') {
      hours = parseFloat(modal.querySelector('#absenceHours').value) || 8;
      if (hours <= 0) {
        await showAlert('Введите положительное число часов', 'warn');
        return;
      }
      if (hours > 24) {
        await showAlert('Часы не могут превышать 24', 'warn');
        return;
      }
    }
    const db = await getDb();
    if (!db) return;
    const insertStmt = db.prepare(`INSERT INTO absences (employee_id, absence_type, start_date, end_date, hours) VALUES (?, ?, ?, ?, ?)`);
    insertStmt.run([user.id, type, start, end, hours]);
    insertStmt.free();
    await saveDb();
    setCache({ projects: null, entries: null, absences: null, workSchedule: null, year: null, month: null });
    modal.remove();
    renderCalendar();
  });
}