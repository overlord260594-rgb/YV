// src/modules/projects/dialogs.js
// Диалоги добавления проекта и подключения
import { getDb, saveDb, clearDbCache } from '../../core/db.js';
import { showAlert, showConfirm } from '../../ui/modal.js';
import { getCurrentUser } from '../../core/auth.js';
import { projRows } from '../../core/utils.js';
import { ACTIVITY_TYPES, mapProj } from './utils.js';
import { loadProjectsTab } from './index.js';
import { clearCache } from '../calendar/data.js';
import { loadTimerTab } from '../calendar/index.js';
import { state } from './list.js';

// ========== ОБНОВЛЕНИЕ ПОСЛЕ СОХРАНЕНИЯ ==========
async function refreshAfterSave() {
  clearDbCache();
  const freshDb = await getDb();
  window.appState.db = freshDb;
  return freshDb;
}

// ========== ГЛАВНЫЙ ДИАЛОГ ДОБАВЛЕНИЯ ==========
// @param {Function} [onClose] — опциональный callback, вызывается при закрытии диалога
//                              (сохранение или отмена). Используется для интеграции с TimeTracker.
export async function showAddProjectDialog(onClose) {
  const db = await getDb();
  if (!db) return;
  const employeeId = getCurrentUser().id;

  // Получаем списки проектов для выпадающих списков
  const activeProjects = projRows(db,
    `SELECT id, code, name, activity_type, due_date FROM projects
     WHERE is_archived = 0 AND is_internal = 0 AND activity_type != 'other'
     ORDER BY name`, []);
  const archivedProjects = projRows(db,
    `SELECT id, code, name, activity_type FROM projects
     WHERE is_archived = 1 AND is_internal = 0 AND activity_type != 'other'
     ORDER BY name`, []);
  const activeOtherProjects = projRows(db,
    `SELECT id, name FROM projects
     WHERE is_internal = 1 AND activity_type = 'other' AND id NOT IN (5, 6)
       AND is_archived = 0
     ORDER BY name`, []);
  const archivedOtherProjects = projRows(db,
    `SELECT id, name FROM projects
     WHERE is_internal = 1 AND activity_type = 'other' AND id NOT IN (5, 6)
       AND is_archived = 1
     ORDER BY name`, []);

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50';
  modal.innerHTML = `
    <div class="bg-white rounded-lg p-6 w-[750px] max-h-[90vh] overflow-y-auto">
      <h3 class="text-lg font-bold mb-4">Добавление проекта / деятельности</h3>

      <!-- Переключатель -->
      <div class="flex border border-gray-300 rounded-lg overflow-hidden mb-4">
        <button id="modeProject" class="flex-1 py-2 px-4 bg-blue-500 text-white font-medium">Проектная деятельность</button>
        <button id="modeOther" class="flex-1 py-2 px-4 bg-gray-200 text-gray-700 font-medium">Иная деятельность</button>
      </div>

      <!-- БЛОК: Проектная деятельность -->
      <div id="projectBlock">
        <div class="flex gap-2 mb-4">
          <button class="activity-btn flex-1 py-2 px-3 rounded border-2 border-orange-400 bg-orange-50 text-orange-700 font-medium" data-type="development" title="${ACTIVITY_TYPES.development.tooltip}">
            🔨 Разработка
          </button>
          <button class="activity-btn flex-1 py-2 px-3 rounded border-2 border-gray-300 bg-white text-gray-700" data-type="supervision" title="${ACTIVITY_TYPES.supervision.tooltip}">
            🕵️ Авторский надзор
          </button>
          <button class="activity-btn flex-1 py-2 px-3 rounded border-2 border-gray-300 bg-white text-gray-700" data-type="changes" title="${ACTIVITY_TYPES.changes.tooltip}">
            📝 Изменения
          </button>
        </div>

        <!-- Форма для РАЗРАБОТКИ -->
        <div id="formDevelopment" class="space-y-3">
          <div>
            <label class="block text-sm font-medium">Подключиться к активному проекту</label>
            <select id="devConnectProject" class="w-full border rounded px-2 py-1 mt-1">
              <option value="">-- Создать новый проект --</option>
              ${activeProjects.filter(p => p.activity_type === 'development').map(p =>
                `<option value="${p.id}">${p.code || ''} ${p.name}</option>`).join('')}
            </select>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-sm font-medium">Обозначение</label>
              <input id="devCode" class="w-full border rounded px-2 py-1 mt-1" placeholder="5116.00.00.000">
            </div>
            <div>
              <label class="block text-sm font-medium">Наименование <span class="text-red-500">*</span></label>
              <input id="devName" class="w-full border rounded px-2 py-1 mt-1" placeholder="Миксер передвижной">
            </div>
            <div>
              <label class="block text-sm font-medium">Номер заявки</label>
              <input id="devRequest" class="w-full border rounded px-2 py-1 mt-1" placeholder="253-2026">
            </div>
            <div>
              <label class="block text-sm font-medium">Производство</label>
              <input id="devProduction" class="w-full border rounded px-2 py-1 mt-1" placeholder="КАДП/СП/ПП">
            </div>
            <div>
              <label class="block text-sm font-medium">Цех</label>
              <input id="devWorkshop" class="w-full border rounded px-2 py-1 mt-1" placeholder="КЦ/ДП-3/ППП">
            </div>
            <div>
              <label class="block text-sm font-medium">Представитель цеха</label>
              <input id="devWorkshopRep" class="w-full border rounded px-2 py-1 mt-1" placeholder="ФИО представителя цеха">
            </div>
            <div>
              <label class="block text-sm font-medium">Агрегат</label>
              <input id="devAggregate" class="w-full border rounded px-2 py-1 mt-1" placeholder="Грохот/Платформа/дробилка">
            </div>
            <div>
              <label class="block text-sm font-medium">Плановая дата сдачи <span class="text-red-500">*</span></label>
              <input id="devDueDate" type="date" class="w-full border rounded px-2 py-1 mt-1">
            </div>
          </div>
          <div>
            <label class="block text-sm font-medium">Цель / необходимые работы</label>
            <textarea id="devWorks" rows="2" class="w-full border rounded px-2 py-1 mt-1" placeholder="Разработать КД на металлоконструкцию"></textarea>
          </div>
        </div>

        <!-- Форма для АВТОРСКОГО НАДЗОРА -->
        <div id="formSupervision" class="space-y-3 hidden">
          <div>
            <label class="block text-sm font-medium">Подключиться к активному проекту</label>
            <select id="supConnectActive" class="w-full border rounded px-2 py-1 mt-1">
              <option value="">-- Создать новый проект надзора --</option>
              ${activeProjects.filter(p => p.activity_type === 'supervision').map(p =>
                `<option value="${p.id}">${p.code || ''} ${p.name}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-sm font-medium">Или начать надзор существующего (архивного) проекта</label>
            <input id="supArchiveSearch" type="text" list="supArchiveList" class="w-full border rounded px-2 py-1 mt-1" placeholder="Начните вводить название...">
            <datalist id="supArchiveList">
              ${archivedProjects.map(p => `<option value="${p.name} (${p.code || ''})" data-id="${p.id}"></option>`).join('')}
            </datalist>
          </div>
          <div class="grid grid-cols-2 gap-3 mt-2">
             <div>
                <label class="block text-sm font-medium">Наименование (если новый) <span class="text-red-500">*</span></label>
                <input id="supNewName" class="w-full border rounded px-2 py-1 mt-1" placeholder="Наименование надзора">
             </div>
             <div>
                <label class="block text-sm font-medium">Обозначение</label>
                <input id="supNewCode" class="w-full border rounded px-2 py-1 mt-1" placeholder="5116.00.00.000">
             </div>
          </div>
          <div>
            <label class="block text-sm font-medium">Цель авторского надзора</label>
            <textarea id="supGoal" rows="2" class="w-full border rounded px-2 py-1 mt-1" placeholder="Сопровождение монтажа..."></textarea>
          </div>
        </div>

        <!-- Форма для ИЗМЕНЕНИЙ -->
        <div id="formChanges" class="space-y-3 hidden">
          <div>
            <label class="block text-sm font-medium">Подключиться к активному проекту</label>
            <select id="chConnectActive" class="w-full border rounded px-2 py-1 mt-1">
              <option value="">-- Создать новый проект изменений --</option>
              ${activeProjects.filter(p => p.activity_type === 'changes').map(p =>
                `<option value="${p.id}">${p.code || ''} ${p.name}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-sm font-medium">Или вносить изменения в существующий (архивный) проект</label>
            <input id="chArchiveSearch" type="text" list="chArchiveList" class="w-full border rounded px-2 py-1 mt-1" placeholder="Начните вводить название...">
            <datalist id="chArchiveList">
              ${archivedProjects.map(p => `<option value="${p.name} (${p.code || ''})" data-id="${p.id}"></option>`).join('')}
            </datalist>
          </div>
          <div class="grid grid-cols-2 gap-3 mt-2">
             <div>
                <label class="block text-sm font-medium">Наименование (если новый) <span class="text-red-500">*</span></label>
                <input id="chNewName" class="w-full border rounded px-2 py-1 mt-1" placeholder="Наименование изменений">
             </div>
             <div>
                <label class="block text-sm font-medium">Обозначение</label>
                <input id="chNewCode" class="w-full border rounded px-2 py-1 mt-1" placeholder="5116.00.00.000">
             </div>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-sm font-medium">Номер карточки об изменении <span class="text-red-500">*</span></label>
              <input id="chCardNumber" class="w-full border rounded px-2 py-1 mt-1" placeholder="КЦ/1-584">
            </div>
            <div>
              <label class="block text-sm font-medium">Дата открытия карточки <span class="text-red-500">*</span></label>
              <input id="chCardDate" type="date" class="w-full border rounded px-2 py-1 mt-1">
            </div>
          </div>
        </div>
      </div>

      <!-- БЛОК: Иная деятельность -->
      <div id="otherBlock" class="hidden space-y-3">
        <div>
          <label class="block text-sm font-medium">Подключиться к активной иной деятельности</label>
          <select id="otherConnectActive" class="w-full border rounded px-2 py-1 mt-1">
            <option value="">-- Выберите --</option>
            ${activeOtherProjects.map(p => `<option value="${p.id}">${p.name}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="block text-sm font-medium">Или вернуть архивную деятельность</label>
          <select id="otherConnectArchive" class="w-full border rounded px-2 py-1 mt-1">
            <option value="">-- Выберите --</option>
            ${archivedOtherProjects.map(p => `<option value="${p.id}">${p.name}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="block text-sm font-medium">Или создать новую</label>
          <input id="otherNewName" class="w-full border rounded px-2 py-1 mt-1" placeholder="Название деятельности">
        </div>
      </div>

      <div class="mt-4 flex justify-end space-x-2">
        <button id="cancelProjectBtn" class="bg-gray-300 px-4 py-2 rounded">Отмена</button>
        <button id="saveProjectBtn" class="bg-blue-500 text-white px-4 py-2 rounded">Сохранить</button>
      </div>
    </div>
  `;
  // Оборачиваем modal.remove()
  const _originalRemove = modal.remove.bind(modal);
  modal.remove = () => {
    window.isModalOpen = false; // <-- СБРАСЫВАЕМ ФЛАГ
    _originalRemove();
    if (typeof onClose === 'function') {
      try { onClose(); } catch (e) { console.error('[Dialog] Ошибка onClose:', e); }
    }
  };
  
  document.body.appendChild(modal);
  window.isModalOpen = true; // <-- СТАВИМ ФЛАГ

  // ========== ЛОГИКА ПЕРЕКЛЮЧЕНИЯ ==========
  let currentMode = 'project'; // 'project' или 'other'
  let currentActivityType = 'development';

  const modeProjectBtn = modal.querySelector('#modeProject');
  const modeOtherBtn = modal.querySelector('#modeOther');
  const projectBlock = modal.querySelector('#projectBlock');
  const otherBlock = modal.querySelector('#otherBlock');

  modeProjectBtn.addEventListener('click', () => {
    currentMode = 'project';
    modeProjectBtn.className = 'flex-1 py-2 px-4 bg-blue-500 text-white font-medium';
    modeOtherBtn.className = 'flex-1 py-2 px-4 bg-gray-200 text-gray-700 font-medium';
    projectBlock.classList.remove('hidden');
    otherBlock.classList.add('hidden');
  });

  modeOtherBtn.addEventListener('click', () => {
    currentMode = 'other';
    modeOtherBtn.className = 'flex-1 py-2 px-4 bg-blue-500 text-white font-medium';
    modeProjectBtn.className = 'flex-1 py-2 px-4 bg-gray-200 text-gray-700 font-medium';
    otherBlock.classList.remove('hidden');
    projectBlock.classList.add('hidden');
  });

  // Переключение типов деятельности
  modal.querySelectorAll('.activity-btn').forEach(btn => {
    btn.addEventListener('click', function() {
      currentActivityType = this.dataset.type;
      modal.querySelectorAll('.activity-btn').forEach(b => {
        b.className = 'activity-btn flex-1 py-2 px-3 rounded border-2 border-gray-300 bg-white text-gray-700';
      });
      const colors = {
        development: 'border-orange-400 bg-orange-50 text-orange-700',
        supervision: 'border-green-400 bg-green-50 text-green-700',
        changes: 'border-blue-400 bg-blue-50 text-blue-700'
      };
      this.className = 'activity-btn flex-1 py-2 px-3 rounded border-2 ' + colors[currentActivityType] + ' font-medium';

      modal.querySelector('#formDevelopment').classList.toggle('hidden', currentActivityType !== 'development');
      modal.querySelector('#formSupervision').classList.toggle('hidden', currentActivityType !== 'supervision');
      modal.querySelector('#formChanges').classList.toggle('hidden', currentActivityType !== 'changes');
    });
  });

  // ========== ОТМЕНА ==========
  modal.querySelector('#cancelProjectBtn').addEventListener('click', () => modal.remove());

  // ========== СОХРАНЕНИЕ ==========
  modal.querySelector('#saveProjectBtn').addEventListener('click', async () => {
    try {
      if (currentMode === 'project') {
        await saveProjectActivity(db, employeeId, currentActivityType, modal, activeProjects, archivedProjects);
      } else {
        await saveOtherActivity(db, employeeId, modal, activeOtherProjects, archivedOtherProjects);
      }
    } catch (e) {
      console.error('[Dialog] Ошибка сохранения:', e);
      await showAlert('Ошибка: ' + e.message, 'error');
    }
  });
}

// ========== СОХРАНЕНИЕ ПРОЕКТНОЙ ДЕЯТЕЛЬНОСТИ ==========
async function saveProjectActivity(db, employeeId, activityType, modal, activeProjects, archivedProjects) {
  let projectId = null;
  let parentProjectId = null;
  let name = '';
  let code = '';
  let request = '';
  let production = '';
  let workshop = '';
  let workshop_rep = '';
  let aggregate = '';
  let works = '';
  let dueDate = '';
  let changeCardNumber = '';
  let changeCardDate = '';

  if (activityType === 'development') {
    const connectId = parseInt(modal.querySelector('#devConnectProject').value);
    if (connectId) {
      // Подключение к существующему проекту
      projectId = connectId;
    } else {
      // Создание нового
      name = modal.querySelector('#devName').value.trim();
      code = modal.querySelector('#devCode').value.trim();
      request = modal.querySelector('#devRequest').value.trim();
      production = modal.querySelector('#devProduction').value.trim();
      workshop = modal.querySelector('#devWorkshop').value.trim();
      workshop_rep = modal.querySelector('#devWorkshopRep').value.trim();
      aggregate = modal.querySelector('#devAggregate').value.trim();
      dueDate = modal.querySelector('#devDueDate').value;
      works = modal.querySelector('#devWorks').value.trim();

      if (!name) { await showAlert('Введите наименование проекта', 'warn'); return; }
      if (!dueDate) { await showAlert('Укажите плановую дату сдачи', 'warn'); return; }

      // Проверка дубликата по коду
      if (code) {
        const checkStmt = db.prepare("SELECT id FROM projects WHERE code = ?");
        checkStmt.bind([code]);
        if (checkStmt.step()) {
          checkStmt.free();
          await showAlert('Проект с таким обозначением уже существует', 'warn');
          return;
        }
        checkStmt.free();
      }
    }
    } else if (activityType === 'supervision') {
    const connectActiveId = parseInt(modal.querySelector('#supConnectActive').value);
    if (connectActiveId) {
      projectId = connectActiveId;
    } else {
      // Ищем архивный проект
      const searchVal = modal.querySelector('#supArchiveSearch').value.trim();
      const opt = [...modal.querySelectorAll('#supArchiveList option')].find(o => o.value === searchVal);
      const archiveId = opt ? parseInt(opt.dataset.id) : null;
      
      if (archiveId) {
        parentProjectId = archiveId;
        const parentProj = projRows(db, "SELECT * FROM projects WHERE id = ?", [archiveId])[0];
        if (!parentProj) { await showAlert('Архивный проект не найден', 'error'); return; }
        name = parentProj.name + ' (Авторский надзор)';
        code = parentProj.code || '';
        works = modal.querySelector('#supGoal').value.trim();
      } else {
        // Создание с нуля
        name = modal.querySelector('#supNewName').value.trim();
        code = modal.querySelector('#supNewCode').value.trim();
        if (!name) { await showAlert('Введите наименование нового проекта надзора', 'warn'); return; }
        works = modal.querySelector('#supGoal').value.trim();
      }
    }
  } else if (activityType === 'changes') {
    const connectActiveId = parseInt(modal.querySelector('#chConnectActive').value);
    if (connectActiveId) {
      projectId = connectActiveId;
    } else {
      const searchVal = modal.querySelector('#chArchiveSearch').value.trim();
      const opt = [...modal.querySelectorAll('#chArchiveList option')].find(o => o.value === searchVal);
      const archiveId = opt ? parseInt(opt.dataset.id) : null;
      
      if (archiveId) {
        parentProjectId = archiveId;
        const parentProj = projRows(db, "SELECT * FROM projects WHERE id = ?", [archiveId])[0];
        if (!parentProj) { await showAlert('Архивный проект не найден', 'error'); return; }
        name = parentProj.name + ' (Изменения)';
        code = parentProj.code || '';
        changeCardNumber = modal.querySelector('#chCardNumber').value.trim();
        changeCardDate = modal.querySelector('#chCardDate').value;
        if (!changeCardNumber) { await showAlert('Введите номер карточки изменений', 'warn'); return; }
        if (!changeCardDate) { await showAlert('Укажите дату открытия карточки', 'warn'); return; }
      } else {
        name = modal.querySelector('#chNewName').value.trim();
        code = modal.querySelector('#chNewCode').value.trim();
        if (!name) { await showAlert('Введите наименование нового проекта изменений', 'warn'); return; }
        changeCardNumber = modal.querySelector('#chCardNumber').value.trim();
        changeCardDate = modal.querySelector('#chCardDate').value;
        if (!changeCardNumber) { await showAlert('Введите номер карточки изменений', 'warn'); return; }
        if (!changeCardDate) { await showAlert('Укажите дату открытия карточки', 'warn'); return; }
      }
    }
  }

  // Если создаём новый проект
  if (!projectId) {
    const insProj = db.prepare(`
      INSERT INTO projects (code, name, activity_type, parent_project_id, change_card_number, change_card_date,
                            aggregate, request_number, production, workshop, required_works, due_date,
                            status, is_internal, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'В работе', 0, ?)
    `);
    insProj.run([
    code, name, activityType, parentProjectId, changeCardNumber, changeCardDate,
    aggregate, request, production, workshop, workshop_rep, works, dueDate, employeeId
    ]);
    insProj.free();

    const idResult = db.exec("SELECT last_insert_rowid()");
    projectId = idResult[0].values[0][0];
  }

  // Добавляем текущего сотрудника в участники
  const insMem = db.prepare(`
    INSERT OR IGNORE INTO project_members (project_id, employee_id, employee_status)
    VALUES (?, ?, 'active')
  `);
  insMem.run([projectId, employeeId]);
  insMem.free();

  await saveDb();
  await refreshAfterSave();
  clearCache();
  state.currentPage = 0;
  await loadProjectsTab();
  await loadTimerTab();
  modal.remove();
  await showAlert('Проект создан / подключены', 'success');
}

// ========== СОХРАНЕНИЕ ИНОЙ ДЕЯТЕЛЬНОСТИ ==========
async function saveOtherActivity(db, employeeId, modal, activeOtherProjects, archivedOtherProjects) {
  const connectActiveId = parseInt(modal.querySelector('#otherConnectActive').value);
  const connectArchiveId = parseInt(modal.querySelector('#otherConnectArchive').value);
  const newName = modal.querySelector('#otherNewName').value.trim();

  let projectId = null;

  if (connectActiveId) {
    projectId = connectActiveId;
  } else if (connectArchiveId) {
    // Возвращаем из архива для текущего сотрудника
    projectId = connectArchiveId;
    const updMem = db.prepare(`
      UPDATE project_members SET employee_status = 'active', completed_at = NULL
      WHERE project_id = ? AND employee_id = ?
    `);
    updMem.run([projectId, employeeId]);
    if (updMem.changes === 0) {
      const insMem = db.prepare(`INSERT OR IGNORE INTO project_members (project_id, employee_id, employee_status) VALUES (?, ?, 'active')`);
      insMem.run([projectId, employeeId]);
      insMem.free();
    }
    updMem.free();
  } else if (newName) {
    // Создаём новую
    const insProj = db.prepare(`
      INSERT INTO projects (name, activity_type, is_internal, created_by)
      VALUES (?, 'other', 1, ?)
    `);
    insProj.run([newName, employeeId]);
    insProj.free();
    const idResult = db.exec("SELECT last_insert_rowid()");
    projectId = idResult[0].values[0][0];
  } else {
    await showAlert('Выберите активность или введите название', 'warn');
    return;
  }

  // Добавляем текущего сотрудника в участники (если ещё не добавлен)
  const insMem = db.prepare(`
    INSERT OR IGNORE INTO project_members (project_id, employee_id, employee_status)
    VALUES (?, ?, 'active')
  `);
  insMem.run([projectId, employeeId]);
  insMem.free();

  await saveDb();
  await refreshAfterSave();
  clearCache();
  state.currentPage = 0;
  await loadProjectsTab();
  await loadTimerTab();
  modal.remove();
  await showAlert('Деятельность добавлена', 'success');
}

// ========== ДИАЛОГ ПОДКЛЮЧЕНИЯ К ПРОЕКТУ ОТДЕЛА ==========
export async function joinDepartmentProject(projectId) {
  if (!await showConfirm('Присоединиться к проекту?', {
    title: 'Подключение',
    confirmText: 'Присоединиться'
  })) return;

  const db = await getDb();
  if (!db) return;
  const employeeId = getCurrentUser().id;

  const insMem = db.prepare(`
    INSERT OR IGNORE INTO project_members (project_id, employee_id, employee_status)
    VALUES (?, ?, 'active')
  `);
  insMem.run([projectId, employeeId]);
  insMem.free();

  await saveDb();
  await refreshAfterSave();
  clearCache();
  state.currentPage = 0;
  await loadProjectsTab();
  await loadTimerTab();
  await showAlert('Вы подключены к проекту', 'success');
}