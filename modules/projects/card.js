// src/modules/projects/card.js
// Карточка проекта: 4 вкладки (Общие, Моя сводка, Сводка отдела, Участники)
import { getDb, saveDb } from '../../core/db.js';
import { showAlert, showConfirm } from '../../ui/modal.js';
import { showLoader, hideLoader } from '../../ui/loader.js';
import { getCurrentUser } from '../../core/auth.js';
import { projRows } from '../../core/utils.js';
import {
  getActivityLabel, getActivityColor, mapProj,
  hoursSumForProject, formatsSumForProject, hoursByCategoryForProject
} from './utils.js';
import { renderMembers } from './members.js';
import { completeMyProject, restoreMyProject, deleteMyParticipation } from './actions.js';
import { state } from './list.js';
import { loadProjectsTab } from './index.js';
import { clearCache } from '../calendar/data.js';
import { loadTimerTab } from '../calendar/index.js';

export async function openProjectCard(projectId) {
  showLoader('Загрузка карточки проекта...');
  const db = await getDb();
  if (!db) { hideLoader(); return; }
  // ===== ДИАГНОСТИКА ФОРМАТОВ (временный блок) =====
  console.log('=== ДИАГНОСТИКА ФОРМАТОВ ===');
  const tables = ['a1_formats', 'check_formats', 'change_formats'];
  for (const table of tables) {
    // 1. Структура таблицы
    const infoStmt = db.prepare(`PRAGMA table_info(${table})`);
    console.log(`\n📋 Структура ${table}:`);
    while (infoStmt.step()) {
      const col = infoStmt.getAsObject();
      console.log(`  - ${col.name} (${col.type})`);
    }
    infoStmt.free();

    // 2. Количество записей для конкретного проекта и сотрудника
    // (пока не знаем projectId и empId – вычислим позже)
  }
  // ===== КОНЕЦ ДИАГНОСТИКИ =====
  const projRowsData = projRows(db, "SELECT * FROM projects WHERE id = ?", [projectId]);
  if (!projRowsData.length) {
    hideLoader();
    await showAlert('Проект не найден', 'error');
    return;
  }
  const proj = mapProj(projRowsData[0]);

  const empId = getCurrentUser().id;
    // ===== ДИАГНОСТИКА – количество записей форматов =====
  console.log(`\n🔍 Проверка записей для проекта ${proj.id} и сотрудника ${empId}:`);
  for (const table of tables) {
    const countStmt = db.prepare(`SELECT COUNT(*) FROM ${table} WHERE project_id = ? AND employee_id = ?`);
    countStmt.bind([proj.id, empId]);
    let cnt = 0;
    if (countStmt.step()) cnt = countStmt.get(0);
    countStmt.free();
    console.log(`  ${table}: ${cnt} записей`);
  }

  // Дополнительно – проверим, есть ли записи вообще (без фильтра по сотруднику)
  console.log(`\n📊 Всего записей в таблицах (без фильтра по сотруднику):`);
  for (const table of tables) {
    const allStmt = db.prepare(`SELECT COUNT(*) FROM ${table} WHERE project_id = ?`);
    allStmt.bind([proj.id]);
    let total = 0;
    if (allStmt.step()) total = allStmt.get(0);
    allStmt.free();
    console.log(`  ${table}: ${total} записей (для проекта)`);
  }
  // ===== КОНЕЦ ДИАГНОСТИКИ =====
  const isManager = getCurrentUser().role === 'manager';
  // Если created_by пустой (старый проект) ИЛИ это текущий пользователь — разрешаем редактирование
  const isCreator = !proj.created_by || Number(proj.created_by) === Number(empId);

  // Проверяем, является ли текущий сотрудник участником
  const memberStmt = db.prepare(`SELECT employee_status FROM project_members WHERE project_id = ? AND employee_id = ?`);
  memberStmt.bind([projectId, empId]);
  let myStatus = null;
  if (memberStmt.step()) myStatus = memberStmt.getAsObject().employee_status;
  memberStmt.free();

  const activityColor = getActivityColor(proj.activity_type);
  const activityLabel = getActivityLabel(proj.activity_type);

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50';
  modal.innerHTML = `
    <div class="bg-white rounded-lg p-6 w-[950px] max-h-[90vh] overflow-y-auto">
      <div class="flex items-center justify-between mb-2">
        <h3 class="text-lg font-bold">Карточка проекта</h3>
        <span class="text-xs px-2 py-1 rounded text-white" style="background-color:${activityColor};">${activityLabel}</span>
      </div>
      <div class="text-sm text-gray-600 mb-3">${proj.code ? proj.code + ' · ' : ''}${proj.name}</div>

      <div class="flex border-b mb-4 flex-wrap">
        <button class="card-tab px-4 py-2 text-sm font-medium text-blue-600 border-b-2 border-blue-600" data-ctab="common">Общие данные</button>
        <button class="card-tab px-4 py-2 text-sm font-medium text-gray-500 border-b-2 border-transparent" data-ctab="my">Моя сводка</button>
        <button class="card-tab px-4 py-2 text-sm font-medium text-gray-500 border-b-2 border-transparent" data-ctab="dept">Сводка по отделу</button>
        <button class="card-tab px-4 py-2 text-sm font-medium text-gray-500 border-b-2 border-transparent" data-ctab="members">Участники</button>
      </div>

      <!-- Кнопка просмотра записей -->
      <div class="mb-4">
        <button id="cardViewNotesBtn" class="bg-gray-600 text-white px-4 py-2 rounded hover:bg-gray-700 text-sm">
          📝 Посмотреть записи
        </button>
      </div>

      <div id="cardContent"></div>

      <div class="mt-4 flex justify-between">
        <div>
          ${myStatus === 'active' ? `
            <button id="cardCompleteBtn" class="bg-yellow-500 text-white px-3 py-2 rounded hover:bg-yellow-600 text-sm">✔ Завершить</button>
            <button id="cardDeleteBtn" class="bg-red-500 text-white px-3 py-2 rounded hover:bg-red-600 text-sm ml-2">🗑 Удалить у себя</button>
          ` : ''}
          ${myStatus === 'completed' ? `
            <button id="cardRestoreBtn" class="bg-green-500 text-white px-3 py-2 rounded hover:bg-green-600 text-sm">↩️ Вернуть в работу</button>
          ` : ''}
        </div>
        <button id="cardCloseBtn" class="bg-gray-300 px-4 py-2 rounded hover:bg-gray-400">Закрыть</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  window.isModalOpen = true;
  hideLoader();
  
  // Обработчик кнопки "Посмотреть записи"
  modal.querySelector('#cardViewNotesBtn').addEventListener('click', () => {
    const notesModal = document.createElement('div');
    notesModal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[99999]';
    
    const sql = `
      SELECT te.entry_date, e.name as emp_name, wc.name as cat_name, te.note 
      FROM time_entries te 
      JOIN employees e ON e.id = te.employee_id 
      LEFT JOIN work_categories wc ON wc.id = te.work_category_id
      WHERE te.project_id = ? AND te.end_time_utc IS NOT NULL AND te.note != ''
      ORDER BY te.entry_date DESC, te.start_time_utc DESC
    `;
    const stmt = db.prepare(sql);
    stmt.bind([proj.id]);
    const rows = [];
    while(stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();

    // Группировка по дате
    const grouped = {};
    rows.forEach(r => {
      if (!grouped[r.entry_date]) grouped[r.entry_date] = [];
      grouped[r.entry_date].push(r);
    });

    let listHtml = '';
    if (Object.keys(grouped).length === 0) {
      listHtml = '<p class="text-gray-500">Записей с комментариями нет.</p>';
    } else {
      for (const date in grouped) {
        listHtml += `<div class="mb-4 border-b pb-2">
          <div class="font-bold text-gray-700 bg-gray-100 p-2 rounded">${date}</div>
          <div class="pl-4 mt-2 space-y-2">`;
        grouped[date].forEach(r => {
          listHtml += `<div class="text-sm">
            <span class="font-semibold text-blue-600">${r.emp_name}</span> 
            <span class="text-gray-500">(${r.cat_name || 'Без категории'})</span>:
            <div class="text-gray-800 whitespace-pre-wrap mt-1">${r.note}</div>
          </div>`;
        });
        listHtml += `</div></div>`;
      }
    }

    notesModal.innerHTML = `
      <div class="bg-white rounded-lg p-6 w-[600px] max-h-[80vh] flex flex-col shadow-xl">
        <div class="flex justify-between items-center mb-4">
          <h3 class="text-lg font-bold">Записи по проекту</h3>
          <button id="closeNotesBtn" class="text-gray-500 hover:text-gray-700 text-xl font-bold">✕</button>
        </div>
        <div class="overflow-y-auto flex-1 pr-2">
          ${listHtml}
        </div>
      </div>
    `;
    document.body.appendChild(notesModal);
    notesModal.querySelector('#closeNotesBtn').addEventListener('click', () => notesModal.remove());
  });

  const content = modal.querySelector('#cardContent');
  modal.querySelector('#cardCloseBtn').addEventListener('click', () => modal.remove());

  const completeBtn = modal.querySelector('#cardCompleteBtn');
  if (completeBtn) completeBtn.addEventListener('click', async () => {
    modal.remove();
    await completeMyProject(projectId);
  });

  const restoreBtn = modal.querySelector('#cardRestoreBtn');
  if (restoreBtn) restoreBtn.addEventListener('click', async () => {
    modal.remove();
    await restoreMyProject(projectId);
  });

  const deleteBtn = modal.querySelector('#cardDeleteBtn');
  if (deleteBtn) deleteBtn.addEventListener('click', async () => {
    modal.remove();
    await deleteMyParticipation(projectId);
  });

  // Навигация по вкладкам
  modal.querySelectorAll('.card-tab').forEach(b => b.addEventListener('click', function() {
    modal.querySelectorAll('.card-tab').forEach(x => {
      x.classList.remove('text-blue-600', 'border-blue-600');
      x.classList.add('text-gray-500', 'border-transparent');
    });
    this.classList.add('text-blue-600', 'border-blue-600');
    this.classList.remove('text-gray-500', 'border-transparent');
    const t = this.dataset.ctab;
    if (t === 'common') renderCommon(content, modal, db, proj, empId, isManager, isCreator);
    else if (t === 'my') renderMySummary(content, db, proj, empId);
    else if (t === 'dept') renderDeptSummary(content, db, proj);
    else if (t === 'members') renderMembers(modal, projectId, proj, isManager, isCreator);
  }));

  // Первый рендер
  renderCommon(content, modal, db, proj, empId, isManager, isCreator);
}

// ========== ВКЛАДКА "ОБЩИЕ ДАННЫЕ" ==========
function renderCommon(content, modal, db, proj, empId, isManager, isCreator) {
  const canEdit = isManager || isCreator;
  const disabled = canEdit ? '' : 'disabled';

  // Родительский проект (если есть)
  let parentInfo = '';
  if (proj.parent_project_id) {
    const parent = projRows(db, "SELECT name, code FROM projects WHERE id = ?", [proj.parent_project_id])[0];
    if (parent) {
      parentInfo = `
        <div class="col-span-full bg-blue-50 border border-blue-200 rounded p-2 text-sm">
          🔗 Связан с проектом: <strong>${parent.code ? parent.code + ' ' : ''}${parent.name}</strong>
        </div>
      `;
    }
  }

  // Карточка изменений (если тип = changes)
  let changeCardInfo = '';
  if (proj.activity_type === 'changes') {
    changeCardInfo = `
      <div>
        <label class="text-sm font-medium">Номер карточки изменений</label>
        <input id="cardChangeCardNumber" class="w-full border rounded px-2 py-1" value="${proj.change_card_number || ''}" ${disabled}>
      </div>
      <div>
        <label class="text-sm font-medium">Дата открытия карточки</label>
        <input id="cardChangeCardDate" type="date" class="w-full border rounded px-2 py-1" value="${proj.change_card_date || ''}" ${disabled}>
      </div>
    `;
  }

  content.innerHTML = `
    <div class="grid grid-cols-2 gap-3">
      <div>
        <label class="text-sm font-medium">Тип деятельности</label>
        <select id="cardActivityType" class="w-full border rounded px-2 py-1" ${disabled}>
          <option value="development" ${proj.activity_type === 'development' ? 'selected' : ''}>Разработка</option>
          <option value="supervision" ${proj.activity_type === 'supervision' ? 'selected' : ''}>Авторский надзор</option>
          <option value="changes" ${proj.activity_type === 'changes' ? 'selected' : ''}>Изменения</option>
          <option value="other" ${proj.activity_type === 'other' ? 'selected' : ''}>Иная деятельность</option>
        </select>
      </div>
      <div>
        <label class="text-sm font-medium">Обозначение</label>
        <input id="cardCode" class="w-full border rounded px-2 py-1" value="${proj.code || ''}" ${disabled}>
      </div>
      <div>
        <label class="text-sm font-medium">Наименование</label>
        <input id="cardName" class="w-full border rounded px-2 py-1" value="${proj.name || ''}" ${disabled}>
      </div>
      <div>
        <label class="text-sm font-medium">Номер заявки</label>
        <input id="cardRequest" class="w-full border rounded px-2 py-1" value="${proj.request_number || ''}" ${disabled}>
      </div>
      <div>
        <label class="text-sm font-medium">Производство</label>
        <input id="cardProduction" class="w-full border rounded px-2 py-1" value="${proj.production || ''}" ${disabled}>
      </div>
      <div>
        <label class="text-sm font-medium">Цех</label>
        <input id="cardWorkshop" class="w-full border rounded px-2 py-1" value="${proj.workshop || ''}" ${disabled}>
      </div>
      <div>
        <label class="text-sm font-medium">Агрегат</label>
        <input id="cardAggregate" class="w-full border rounded px-2 py-1" value="${proj.aggregate || ''}" ${disabled}>
      </div>
      <div>
        <label class="text-sm font-medium">Представитель цеха</label>
        <input id="cardRep" class="w-full border rounded px-2 py-1" value="${proj.workshop_rep || ''}" ${disabled}>
      </div>
      <div>
        <label class="text-sm font-medium">Плановая дата сдачи</label>
        <input id="cardDue" type="date" class="w-full border rounded px-2 py-1" value="${proj.due_date || ''}" ${disabled}>
      </div>
      <div class="col-span-full">
        <label class="text-sm font-medium">Цель / необходимые работы</label>
        <textarea id="cardWorks" rows="2" class="w-full border rounded px-2 py-1" ${disabled}>${proj.required_works || ''}</textarea>
      </div>
      ${changeCardInfo}
      ${parentInfo}
    </div>
    ${canEdit ? `<div class="mt-3 flex gap-2 flex-wrap">
      <button id="cardSaveBtn" class="bg-blue-500 text-white px-4 py-2 rounded hover:bg-blue-600 text-sm">Сохранить изменения</button>
      ${proj.activity_type === 'development' ? `
        <button id="cardStartSupervisionBtn" class="bg-green-500 text-white px-4 py-2 rounded hover:bg-green-600 text-sm">🕵️ Начать авторский надзор</button>
        <button id="cardStartChangesBtn" class="bg-blue-500 text-white px-4 py-2 rounded hover:bg-blue-600 text-sm"> Внести изменения</button>
      ` : ''}
    </div>` : ''}
  `;

  if (canEdit) {
    modal.querySelector('#cardSaveBtn').addEventListener('click', async () => {
      const newActivityType = modal.querySelector('#cardActivityType').value;
      // 🔑 ИСПРАВЛЕНИЕ: при смене типа автоматически пересчитываем is_internal
      const newIsInternal = (newActivityType === 'other') ? 1 : 0;
      const updStmt = db.prepare(`UPDATE projects SET activity_type=?, is_internal=?, code=?, name=?, request_number=?, production=?, workshop=?, aggregate=?, workshop_rep=?, required_works=?, due_date=?, change_card_number=?, change_card_date=? WHERE id=?`);
      updStmt.run([
        newActivityType,
        newIsInternal,
        modal.querySelector('#cardCode').value.trim(),
        modal.querySelector('#cardName').value.trim(),
        modal.querySelector('#cardRequest').value.trim(),
        modal.querySelector('#cardProduction').value.trim(),
        modal.querySelector('#cardWorkshop').value.trim(),
        modal.querySelector('#cardAggregate').value.trim(),
        modal.querySelector('#cardRep').value.trim(),
        modal.querySelector('#cardWorks').value.trim(),
        modal.querySelector('#cardDue').value || '',
        proj.activity_type === 'changes' ? (modal.querySelector('#cardChangeCardNumber')?.value.trim() || '') : (proj.change_card_number || ''),
        proj.activity_type === 'changes' ? (modal.querySelector('#cardChangeCardDate')?.value || '') : (proj.change_card_date || ''),
        proj.id
      ]);
      updStmt.free();
      await saveDb();
      await showAlert('Сохранено', 'success');
    });
  }
  // Обработчики кнопок "Начать авторский надзор" и "Внести изменения"
  const startSupervisionBtn = modal.querySelector('#cardStartSupervisionBtn');
  if (startSupervisionBtn) {
    startSupervisionBtn.addEventListener('click', async () => {
      modal.remove();
      // Передаём projectId и proj напрямую
      await startSupervisionFromCard(proj.id, proj);
    });
  }

  const startChangesBtn = modal.querySelector('#cardStartChangesBtn');
  if (startChangesBtn) {
    startChangesBtn.addEventListener('click', async () => {
      modal.remove();
      // Передаём projectId и proj напрямую
      await startChangesFromCard(proj.id, proj);
    });
  }
}
// ========== БЫСТРОЕ СОЗДАНИЕ НАДЗОРА/ИЗМЕНЕНИЙ ИЗ КАРТОЧКИ ==========
async function startSupervisionFromCard(parentProjectId, parentProj) {
  const db = await getDb();
  if (!db) return;
  const empId = getCurrentUser().id;

  // Ищем активный проект надзора с parent_project_id = текущий
  const existingStmt = db.prepare(`
    SELECT p.id, p.name FROM projects p
    JOIN project_members pm ON p.id = pm.project_id
    WHERE p.parent_project_id = ? AND p.activity_type = 'supervision' 
      AND p.is_archived = 0 AND pm.employee_id = ?
  `);
  existingStmt.bind([parentProjectId, empId]);
  
  if (existingStmt.step()) {
    const existing = existingStmt.getAsObject();
    existingStmt.free();
    
    if (await showConfirm(`Вы уже участвуете в проекте "${existing.name}" (Авторский надзор).\n\nПрисоединиться к нему?`, {
      title: 'Проект найден',
      confirmText: 'Присоединиться'
    })) {
      // Просто добавляем участника (если ещё не добавлен)
      const insMem = db.prepare(`INSERT OR IGNORE INTO project_members (project_id, employee_id, employee_status) VALUES (?, ?, 'active')`);
      insMem.run([existing.id, empId]);
      insMem.free();
      await saveDb();
      const { clearCache } = await import('../calendar/data.js');
      clearCache();
      state.currentPage = 0;
      const { loadProjectsTab } = await import('./index.js');
      await loadProjectsTab();
      const { loadTimerTab } = await import('../calendar/index.js');
      await loadTimerTab();
      await showAlert('Вы подключены к проекту авторского надзора', 'success');
    }
  } else {
    existingStmt.free();
    // Создаём новый проект надзора
    const goal = await window.showPrompt(`Цель авторского надзора за проектом "${parentProj.name}":`, '', { 
      title: 'Авторский надзор', 
      confirmText: 'Создать' 
    });
    if (goal === null) return;

    const insProj = db.prepare(`
      INSERT INTO projects (code, name, activity_type, parent_project_id, required_works, is_internal, created_by)
      VALUES (?, ?, 'supervision', ?, ?, 0, ?)
    `);
    insProj.run([parentProj.code || '', parentProj.name, parentProjectId, goal, empId]);
    insProj.free();

    const idResult = db.exec("SELECT last_insert_rowid()");
    const newId = idResult[0].values[0][0];

    const insMem = db.prepare(`INSERT INTO project_members (project_id, employee_id, employee_status) VALUES (?, ?, 'active')`);
    insMem.run([newId, empId]);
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
}

async function startChangesFromCard(parentProjectId, parentProj) {
  const db = await getDb();
  if (!db) return;
  const empId = getCurrentUser().id;

  // Ищем активный проект изменений с parent_project_id = текущий
  const existingStmt = db.prepare(`
    SELECT p.id, p.name FROM projects p
    JOIN project_members pm ON p.id = pm.project_id
    WHERE p.parent_project_id = ? AND p.activity_type = 'changes' 
      AND p.is_archived = 0 AND pm.employee_id = ?
  `);
  existingStmt.bind([parentProjectId, empId]);
  
  if (existingStmt.step()) {
    const existing = existingStmt.getAsObject();
    existingStmt.free();
    
    if (await showConfirm(`Вы уже участвуете в проекте "${existing.name}" (Изменения).\n\nПрисоединиться к нему?`, {
      title: 'Проект найден',
      confirmText: 'Присоединиться'
    })) {
      const insMem = db.prepare(`INSERT OR IGNORE INTO project_members (project_id, employee_id, employee_status) VALUES (?, ?, 'active')`);
      insMem.run([existing.id, empId]);
      insMem.free();
      await saveDb();
      const { clearCache } = await import('../calendar/data.js');
      clearCache();
      state.currentPage = 0;
      const { loadProjectsTab } = await import('./index.js');
      await loadProjectsTab();
      const { loadTimerTab } = await import('../calendar/index.js');
      await loadTimerTab();
      await showAlert('Вы подключены к проекту изменений', 'success');
    }
  } else {
    existingStmt.free();
    const cardNumber = await window.showPrompt(`Номер карточки изменений для проекта "${parentProj.name}":`, '', { 
      title: 'Изменения', 
      confirmText: 'Создать' 
    });
    if (!cardNumber) { await showAlert('Номер карточки обязателен', 'warn'); return; }

    const insProj = db.prepare(`
      INSERT INTO projects (code, name, activity_type, parent_project_id, change_card_number, change_card_date, is_internal, created_by)
      VALUES (?, ?, 'changes', ?, ?, date('now'), 0, ?)
    `);
    insProj.run([parentProj.code || '', parentProj.name, parentProjectId, cardNumber, empId]);
    insProj.free();

    const idResult = db.exec("SELECT last_insert_rowid()");
    const newId = idResult[0].values[0][0];

    const insMem = db.prepare(`INSERT INTO project_members (project_id, employee_id, employee_status) VALUES (?, ?, 'active')`);
    insMem.run([newId, empId]);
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
}
// ========== ВКЛАДКА "МОЯ СВОДКА" ==========
// ========== ВКЛАДКА "МОЯ СВОДКА" ==========
function renderMySummary(content, db, proj, empId) {
    console.log(`\n=== renderMySummary ===`);
    console.log(`Проект: ${proj.id}, Сотрудник: ${empId}`);
    
    // Получаем данные по категориям
    const byCat = hoursByCategoryForProject(db, proj.id, empId);
    
    // Суммируем часы из категорий – это и будет общее время
    const totalH = byCat.reduce((acc, r) => acc + Number(r.hours), 0);
    
    // Получаем форматы
    const f = formatsSumForProject(db, proj.id, empId);
    
    console.log(`Результат форматов:`, f);
    console.log(`===================\n`);
    
    content.innerHTML = `
        <div class="grid grid-cols-2 gap-6">
            <div>
                <h4 class="font-semibold text-sm mb-2">Моё время по типам работ (всего ${totalH.toFixed(1)} ч)</h4>
                ${byCat.length ? `
                    <table class="min-w-full text-sm">
                        <tbody>
                            ${byCat.map(r => `
                                <tr>
                                    <td class="border p-1">
                                        <span class="inline-block w-3 h-3 mr-1 rounded" style="background:${r.color || '#ccc'};"></span>
                                        ${r.cat}
                                    </td>
                                    <td class="border p-1 text-center">${Number(r.hours).toFixed(1)} ч</td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                ` : '<p class="text-gray-500 text-sm">Нет записей времени</p>'}
            </div>
            <div>
                <h4 class="font-semibold text-sm mb-2">Мои форматы</h4>
                <table class="min-w-full text-sm">
                    <tbody>
                        <tr>
                            <td class="border p-1">Разработанные (А1)</td>
                            <td class="border p-1 text-center">${f.a1.toFixed(1)}</td>
                        </tr>
                        <tr>
                            <td class="border p-1">Проверенные</td>
                            <td class="border p-1 text-center">${f.check.toFixed(1)}</td>
                        </tr>
                        <tr>
                            <td class="border p-1">Изменения</td>
                            <td class="border p-1 text-center">${f.change.toFixed(1)}</td>
                        </tr>
                        <tr class="bg-gray-50 font-semibold">
                            <td class="border p-1">ИТОГО</td>
                            <td class="border p-1 text-center">${(f.a1 + f.check + f.change).toFixed(1)}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>
    `;
}

// ========== ВКЛАДКА "СВОДКА ПО ОТДЕЛУ" ==========
function renderDeptSummary(content, db, proj) {
  const participants = projRows(db,
    `SELECT e.id, e.name, e.position
     FROM project_members pm
     JOIN employees e ON e.id = pm.employee_id
     WHERE pm.project_id = ?
     ORDER BY e.name`,
    [proj.id]
  );

  let rowsHtml = '';
  let totH = 0, totA1 = 0, totCh = 0, totChg = 0;

  for (const p of participants) {
    // Получаем часы по категориям для сотрудника и суммируем
    const catRows = hoursByCategoryForProject(db, proj.id, p.id);
    const h = catRows.reduce((acc, r) => acc + Number(r.hours), 0);
    const f = formatsSumForProject(db, proj.id, p.id);
    totH += h; totA1 += f.a1; totCh += f.check; totChg += f.change;
    rowsHtml += `
      <tr>
        <td class="border p-1">${p.name} (${p.position || ''})</td>
        <td class="border p-1 text-center">${h.toFixed(1)}</td>
        <td class="border p-1 text-center">${f.a1.toFixed(1)}</td>
        <td class="border p-1 text-center">${f.check.toFixed(1)}</td>
        <td class="border p-1 text-center">${f.change.toFixed(1)}</td>
      </tr>
    `;
  }

  content.innerHTML = `
    <h4 class="font-semibold text-sm mb-2">Сводка по всем участникам проекта</h4>
    ${rowsHtml ? `
      <table class="min-w-full text-sm">
        <thead>
          <tr class="bg-gray-100">
            <th class="border p-1">Сотрудник</th>
            <th class="border p-1">Часы</th>
            <th class="border p-1">А1</th>
            <th class="border p-1">Проверено</th>
            <th class="border p-1">Изменения</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
          <tr class="bg-gray-50 font-semibold">
            <td class="border p-1">ИТОГО</td>
            <td class="border p-1 text-center">${totH.toFixed(1)}</td>
            <td class="border p-1 text-center">${totA1.toFixed(1)}</td>
            <td class="border p-1 text-center">${totCh.toFixed(1)}</td>
            <td class="border p-1 text-center">${totChg.toFixed(1)}</td>
          </tr>
        </tbody>
      </table>
    ` : '<p class="text-gray-500 text-sm">Нет данных по участникам</p>'}
  `;
}