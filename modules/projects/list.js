// src/modules/projects/list.js
// Список проектов: загрузка, отрисовка, пагинация, поиск, фильтры
import { getDb, saveDb } from '../../core/db.js';
import { showAlert, showConfirm } from '../../ui/modal.js';
import { getCurrentUser } from '../../core/auth.js';
import { projRows } from '../../core/utils.js';
import { openProjectCard } from './card.js';
import { completeMyProject, restoreMyProject, deleteMyParticipation } from './actions.js';
import { joinDepartmentProject } from './dialogs.js';
import { ACTIVITY_TYPES, getActivityLabel, getActivityColor, mapProj } from './utils.js';

// ========== СОСТОЯНИЕ ==========
export const state = {
  currentTab: 'my',
  archiveTab: 'my',
  projectSearchQuery: '',
  activityFilter: 'all',
  projectTypeFilter: 'all',
  currentPage: 0,
  totalProjectPages: 0,
  PAGE_SIZE_PROJECTS: 20
};

export function setCurrentPage(page) { state.currentPage = page; }

// ========== ОТРИСОВКА UI ==========
export function renderListUI() {
  const container = document.getElementById('projectsContent');
  if (!container) return;

  container.innerHTML = `
    <div class="flex justify-between items-center mb-4 flex-wrap gap-2">
      <h2 class="text-xl font-semibold">Проекты</h2>
      <div class="flex space-x-2">
        <button id="refreshProjectsBtn" class="bg-gray-500 text-white px-4 py-2 rounded hover:bg-gray-600">🔄 Обновить</button>
        <button id="addProjectBtn" class="bg-blue-500 text-white px-4 py-2 rounded hover:bg-blue-600">➕ Добавить</button>
      </div>
    </div>

    <div class="flex border-b border-gray-200 mb-4">
      <button class="tab-btn-project py-2 px-4 text-sm font-medium text-blue-600 border-b-2 border-blue-600" data-tab="my">Мои проекты</button>
      <button class="tab-btn-project py-2 px-4 text-sm font-medium text-gray-500 hover:text-gray-700 border-b-2 border-transparent" data-tab="dept">Активные отдела</button>
      <button class="tab-btn-project py-2 px-4 text-sm font-medium text-gray-500 hover:text-gray-700 border-b-2 border-transparent" data-tab="archive">Архив</button>
    </div>

    <div id="archiveSubTabs" class="hidden mb-3 space-x-2">
      <button id="archMyBtn" class="px-3 py-1 text-sm rounded bg-blue-500 text-white">Мои проекты</button>
      <button id="archDeptBtn" class="px-3 py-1 text-sm rounded bg-gray-200">Все проекты</button>
    </div>

    <div class="flex flex-wrap items-center gap-3 mb-4 bg-white p-3 rounded shadow">
      <div class="flex-1 min-w-[200px]">
        <input id="projectSearchInput" type="text" placeholder="Поиск по обозначению, наименованию, производству, цеху, агрегату..." class="w-full border rounded px-3 py-1.5 text-sm">
      </div>
      <div>
        <select id="activityFilter" class="border rounded px-3 py-1.5 text-sm">
          <option value="all">Все виды деятельности</option>
          <option value="project">Проектная деятельность</option>
          <option value="other">Иная деятельность</option>
        </select>
      </div>
      <div id="projectTypeFilterWrap">
        <select id="projectTypeFilter" class="border rounded px-3 py-1.5 text-sm">
          <option value="all">Все типы</option>
          <option value="development">Разработка</option>
          <option value="supervision">Авторский надзор</option>
          <option value="changes">Изменения</option>
        </select>
      </div>
      <button id="projectSearchBtn" class="bg-blue-500 text-white px-4 py-1.5 rounded text-sm hover:bg-blue-600">🔍 Найти</button>
      <button id="projectResetFiltersBtn" class="bg-gray-300 px-4 py-1.5 rounded text-sm hover:bg-gray-400">Сбросить</button>
    </div>

    <div id="projectsListContainer" class="bg-white rounded shadow p-4"><p class="text-gray-500">Загрузка...</p></div>

    <div id="paginationControls" class="flex justify-between items-center mt-4 text-sm">
      <span id="paginationInfo" class="text-gray-600"></span>
      <div class="space-x-1">
        <button id="prevPageBtn" class="px-3 py-1 border rounded hover:bg-gray-100 disabled:opacity-50" disabled>◀</button>
        <span id="pageNumbers" class="px-2"></span>
        <button id="nextPageBtn" class="px-3 py-1 border rounded hover:bg-gray-100 disabled:opacity-50" disabled>▶</button>
      </div>
    </div>
  `;
}

// ========== ЗАГРУЗКА СПИСКА ==========
export async function loadList() {
  const db = await getDb();
  const box = document.getElementById('projectsListContainer');
  const sub = document.getElementById('archiveSubTabs');
  const paginationInfo = document.getElementById('paginationInfo');
  const prevBtn = document.getElementById('prevPageBtn');
  const nextBtn = document.getElementById('nextPageBtn');
  const pageNumbers = document.getElementById('pageNumbers');
  const typeFilterWrap = document.getElementById('projectTypeFilterWrap');

  if (!db || !box) return;

  const empId = getCurrentUser().id;
  const { currentTab, archiveTab, projectSearchQuery, activityFilter, projectTypeFilter, PAGE_SIZE_PROJECTS } = state;

  if (sub) sub.classList.toggle('hidden', currentTab !== 'archive');
  if (currentTab === 'archive') {
    const archMy = document.getElementById('archMyBtn');
    const archDept = document.getElementById('archDeptBtn');
    if (archMy) archMy.className = 'px-3 py-1 text-sm rounded ' + (archiveTab === 'my' ? 'bg-blue-500 text-white' : 'bg-gray-200');
    if (archDept) archDept.className = 'px-3 py-1 text-sm rounded ' + (archiveTab === 'dept' ? 'bg-blue-500 text-white' : 'bg-gray-200');
  }

  if (typeFilterWrap) {
    typeFilterWrap.style.display = (activityFilter === 'other' || currentTab === 'archive') ? 'none' : 'block';
  }

  let sql = '';
  let params = [];
  let countSql = '';
  let countParams = [];

  if (currentTab === 'my') {
    sql = `SELECT p.* FROM projects p
           JOIN project_members pm ON pm.project_id = p.id AND pm.employee_id = ?
           WHERE pm.employee_status = 'active' AND p.is_archived = 0`;
    params = [empId];
    countSql = `SELECT COUNT(*) FROM projects p
                JOIN project_members pm ON pm.project_id = p.id AND pm.employee_id = ?
                WHERE pm.employee_status = 'active' AND p.is_archived = 0`;
    countParams = [empId];
  } else if (currentTab === 'dept') {
    sql = `SELECT DISTINCT p.* FROM projects p
           WHERE p.is_archived = 0 AND (p.is_internal = 0 OR p.activity_type = 'other')`;
    countSql = `SELECT COUNT(DISTINCT p.id) FROM projects p
                WHERE p.is_archived = 0 AND (p.is_internal = 0 OR p.activity_type = 'other')`;
  } else if (currentTab === 'archive') {
    if (archiveTab === 'my') {
      sql = `SELECT p.* FROM projects p
             JOIN project_members pm ON pm.project_id = p.id AND pm.employee_id = ?
             WHERE pm.employee_status = 'completed' AND p.is_internal = 0`;
      params = [empId];
      countSql = `SELECT COUNT(*) FROM projects p
                  JOIN project_members pm ON pm.project_id = p.id AND pm.employee_id = ?
                  WHERE pm.employee_status = 'completed' AND p.is_internal = 0`;
      countParams = [empId];
    } else {
      sql = `SELECT DISTINCT p.* FROM projects p
             WHERE p.is_archived = 1 AND p.is_internal = 0`;
      params = [];
      countSql = `SELECT COUNT(DISTINCT p.id) FROM projects p
                  WHERE p.is_archived = 1 AND p.is_internal = 0`;
      countParams = [];
    }
  }

  if (activityFilter === 'project') {
    sql += ` AND p.activity_type IN ('development', 'supervision', 'changes')`;
    countSql += ` AND p.activity_type IN ('development', 'supervision', 'changes')`;
  } else if (activityFilter === 'other') {
    sql += ` AND p.activity_type = 'other'`;
    countSql += ` AND p.activity_type = 'other'`;
  }

  if (projectTypeFilter !== 'all' && activityFilter !== 'other') {
    sql += ` AND p.activity_type = ?`;
    params.push(projectTypeFilter);
    countSql += ` AND p.activity_type = ?`;
    countParams.push(projectTypeFilter);
  }

  if (projectSearchQuery) {
    const q = `%${projectSearchQuery}%`;
    sql += `AND (p.code LIKE ? COLLATE NOCASE OR p.name LIKE ? COLLATE NOCASE OR p.production LIKE ? COLLATE NOCASE OR p.workshop LIKE ? COLLATE NOCASE OR p.aggregate LIKE ? COLLATE NOCASE)`;
    params.push(q, q, q, q, q);
    countSql += `AND (p.code LIKE ? COLLATE NOCASE OR p.name LIKE ? COLLATE NOCASE OR p.production LIKE ? COLLATE NOCASE OR p.workshop LIKE ? COLLATE NOCASE OR p.aggregate LIKE ? COLLATE NOCASE)`;
    countParams.push(q, q, q, q, q);
  }

  const countStmt = db.prepare(countSql);
  countStmt.bind(countParams);
  let totalCount = 0;
  if (countStmt.step()) totalCount = countStmt.get(0);
  countStmt.free();

  state.totalProjectPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE_PROJECTS));
  if (state.currentPage >= state.totalProjectPages) state.currentPage = state.totalProjectPages - 1;
  const offset = state.currentPage * PAGE_SIZE_PROJECTS;

  sql += ` ORDER BY p.name LIMIT ? OFFSET ?`;
  params.push(PAGE_SIZE_PROJECTS, offset);

  const rows = projRows(db, sql, params);
  const projects = rows.map(mapProj);

  if (!projects.length) {
    box.innerHTML = '<p class="text-gray-500">Нет проектов в этом разделе</p>';
  } else {
    renderTable(box, projects, currentTab, archiveTab, empId, db);
  }

  paginationInfo.textContent = `Всего: ${totalCount} проектов, страница ${state.currentPage + 1} из ${state.totalProjectPages}`;
  prevBtn.disabled = state.currentPage === 0;
  nextBtn.disabled = state.currentPage >= state.totalProjectPages - 1;
  pageNumbers.textContent = `${state.currentPage + 1} / ${state.totalProjectPages}`;
}

// ========== ОТРИСОВКА ТАБЛИЦЫ ==========
function renderTable(box, projects, currentTab, archiveTab, empId, db) {
  const isDeptTab = currentTab === 'dept';
  const isArchiveTab = currentTab === 'archive';
  const isMyArchive = isArchiveTab && archiveTab === 'my';

  let headers = `
    <th class="px-3 py-2 text-left" style="width:4px;"></th>
    <th class="px-3 py-2 text-left">Обозначение</th>
    <th class="px-3 py-2 text-left">Наименование</th>
  `;
  if (!isDeptTab) {
    headers += `<th class="px-3 py-2 text-left">Тип</th>`;
  }
  headers += `
    <th class="px-3 py-2 text-left">Плановая дата</th>
    <th class="px-3 py-2 text-left">Производство</th>
    <th class="px-3 py-2 text-left">Цех</th>
    <th class="px-3 py-2 text-left">Агрегат</th>
    <th class="px-3 py-2 text-left">Необходимые работы</th>
  `;
  if (isDeptTab) {
    headers += `<th class="px-3 py-2 text-center">Вы участвуете</th>`;
  }
  headers += `<th class="px-3 py-2 text-center">Действия</th>`;

  let html = `
    <table class="min-w-full table-auto text-sm">
      <thead>
        <tr class="bg-gray-100">${headers}</tr>
      </thead>
      <tbody>
  `;

  for (const p of projects) {
    const color = getActivityColor(p.activity_type);
    const typeLabel = getActivityLabel(p.activity_type);

    let rowHtml = `<tr class="border-b project-row">`;
    rowHtml += `<td class="px-0 py-0" style="border-left: 4px solid ${color};"></td>`;
    rowHtml += `<td class="px-3 py-2">${p.code || ''}</td>`;
    rowHtml += `<td class="px-3 py-2 font-medium">${p.name}</td>`;
    if (!isDeptTab) {
      rowHtml += `<td class="px-3 py-2"><span class="text-xs px-2 py-0.5 rounded text-white" style="background-color:${color};">${typeLabel}</span></td>`;
    }
    rowHtml += `<td class="px-3 py-2">${p.due_date || '—'}</td>`;
    rowHtml += `<td class="px-3 py-2">${p.production || '—'}</td>`;
    rowHtml += `<td class="px-3 py-2">${p.workshop || '—'}</td>`;
    rowHtml += `<td class="px-3 py-2">${p.aggregate || '—'}</td>`;
    rowHtml += `<td class="px-3 py-2" style="max-width:200px; white-space:pre-wrap;">${p.required_works || '—'}</td>`;

    if (isDeptTab) {
      const memberStmt = db.prepare(`SELECT employee_status FROM project_members WHERE project_id = ? AND employee_id = ?`);
      memberStmt.bind([p.id, empId]);
      let participation = '—';
      if (memberStmt.step()) {
        const st = memberStmt.getAsObject().employee_status;
        participation = st === 'active' ? '✅ Да' : '⏹ Завершил';
      }
      memberStmt.free();
      rowHtml += `<td class="px-3 py-2 text-center text-xs">${participation}</td>`;
    }

    let actions = `<button class="text-blue-500 hover:text-blue-700 p-open text-xs" data-id="${p.id}">Карточка</button>`;

    if (currentTab === 'my') {
      actions += ` <button class="text-yellow-600 hover:text-yellow-700 p-complete text-xs" data-id="${p.id}">Завершить</button>`;
      actions += ` <button class="text-red-500 hover:text-red-700 p-delete text-xs" data-id="${p.id}">Удалить</button>`;
    } else if (isDeptTab) {
      const memberStmt = db.prepare(`SELECT id FROM project_members WHERE project_id = ? AND employee_id = ?`);
      memberStmt.bind([p.id, empId]);
      const isMember = memberStmt.step();
      memberStmt.free();
      if (!isMember) {
        actions += ` <button class="text-green-600 hover:text-green-700 p-join text-xs" data-id="${p.id}">Присоединиться</button>`;
      }
    } else if (isMyArchive) {
      if (p.activity_type === 'development') {
        actions += ` <button class="text-green-600 hover:text-green-700 p-start-supervision text-xs" data-id="${p.id}">🕵️ Надзор</button>`;
        actions += ` <button class="text-blue-600 hover:text-blue-700 p-start-changes text-xs" data-id="${p.id}">📝 Изменения</button>`;
      }
      actions += ` <button class="text-green-600 hover:text-green-700 p-restore text-xs" data-id="${p.id}">↩️ Вернуть</button>`;
    } else if (isArchiveTab && archiveTab === 'dept' && getCurrentUser().role === 'manager') {
      actions += ` <button class="text-red-600 hover:text-red-700 p-hard-delete text-xs" data-id="${p.id}">❌ Удалить</button>`;
    }

    rowHtml += `<td class="px-3 py-2 text-center whitespace-nowrap">${actions}</td>`;
    rowHtml += `</tr>`;
    html += rowHtml;
  }

  html += `</tbody></table>`;
  box.innerHTML = html;

  box.querySelectorAll('.p-open').forEach(b => b.addEventListener('click', () => openProjectCard(parseInt(b.dataset.id))));
  box.querySelectorAll('.p-complete').forEach(b => b.addEventListener('click', () => completeMyProject(parseInt(b.dataset.id))));
  box.querySelectorAll('.p-delete').forEach(b => b.addEventListener('click', () => deleteMyParticipation(parseInt(b.dataset.id))));
  box.querySelectorAll('.p-join').forEach(b => b.addEventListener('click', () => joinDepartmentProject(parseInt(b.dataset.id))));
  box.querySelectorAll('.p-restore').forEach(b => b.addEventListener('click', () => restoreMyProject(parseInt(b.dataset.id))));
  box.querySelectorAll('.p-start-supervision').forEach(b => b.addEventListener('click', () => startSupervisionFromArchive(parseInt(b.dataset.id))));
  box.querySelectorAll('.p-start-changes').forEach(b => b.addEventListener('click', () => startChangesFromArchive(parseInt(b.dataset.id))));
  
  box.querySelectorAll('.p-hard-delete').forEach(b => b.addEventListener('click', () => {
    import('./actions.js').then(m => m.hardDeleteProject(parseInt(b.dataset.id)));
  }));
}

// ========== БЫСТРОЕ СОЗДАНИЕ НАДЗОРА/ИЗМЕНЕНИЙ ИЗ АРХИВА ==========
async function startSupervisionFromArchive(parentProjectId) {
  const db = await getDb();
  if (!db) return;
  const parentProj = projRows(db, "SELECT * FROM projects WHERE id = ?", [parentProjectId])[0];
  if (!parentProj) { await showAlert('Проект не найден', 'error'); return; }

  const goal = await window.showPrompt(`Цель авторского надзора за проектом "${parentProj.name}":`, '', { title: 'Авторский надзор', confirmText: 'Создать' });
  if (goal === null) return;

  const employeeId = getCurrentUser().id;
  const insProj = db.prepare(`
    INSERT INTO projects (code, name, activity_type, parent_project_id, required_works, is_internal, created_by)
    VALUES (?, ?, 'supervision', ?, ?, 0, ?)
  `);
  insProj.run([parentProj.code || '', parentProj.name + ' (Авторский надзор)', parentProjectId, goal, employeeId]);
  insProj.free();

  const idResult = db.exec("SELECT last_insert_rowid()");
  const newId = idResult[0].values[0][0];

  const insMem = db.prepare(`INSERT INTO project_members (project_id, employee_id, employee_status) VALUES (?, ?, 'active')`);
  insMem.run([newId, employeeId]);
  insMem.free();

  await saveDb();
  const { clearCache } = await import('../calendar/data.js');
  clearCache();
  state.currentPage = 0;
  const { loadProjectsTab } = await import('./index.js');
  await loadProjectsTab();
  const { loadTimerTab } = await import('../calendar/index.js');
  await loadTimerTab();
  await showAlert('Проект авторского надзора создан', 'success');
}

async function startChangesFromArchive(parentProjectId) {
  const db = await getDb();
  if (!db) return;
  const parentProj = projRows(db, "SELECT * FROM projects WHERE id = ?", [parentProjectId])[0];
  if (!parentProj) { await showAlert('Проект не найден', 'error'); return; }

  const cardNumber = await window.showPrompt(`Номер карточки изменений для проекта "${parentProj.name}":`, '', { title: 'Изменения', confirmText: 'Создать' });
  if (!cardNumber) { await showAlert('Номер карточки обязателен', 'warn'); return; }

  const employeeId = getCurrentUser().id;
  const insProj = db.prepare(`
    INSERT INTO projects (code, name, activity_type, parent_project_id, change_card_number, change_card_date, is_internal, created_by)
    VALUES (?, ?, 'changes', ?, ?, date('now'), 0, ?)
  `);
  insProj.run([parentProj.code || '', parentProj.name + ' (Изменения)', parentProjectId, cardNumber, employeeId]);
  insProj.free();

  const idResult = db.exec("SELECT last_insert_rowid()");
  const newId = idResult[0].values[0][0];

  const insMem = db.prepare(`INSERT INTO project_members (project_id, employee_id, employee_status) VALUES (?, ?, 'active')`);
  insMem.run([newId, employeeId]);
  insMem.free();

  await saveDb();
  const { clearCache } = await import('../calendar/data.js');
  clearCache();
  state.currentPage = 0;
  const { loadProjectsTab } = await import('./index.js');
  await loadProjectsTab();
  const { loadTimerTab } = await import('../calendar/index.js');
  await loadTimerTab();
  await showAlert('Проект изменений создан', 'success');
}