// src/modules/reports/index.js
// Модуль отчётов – с выбором фильтров через чекбоксы

import { getDb } from '../../core/db.js';
import { showAlert } from '../../ui/modal.js';
import { showLoader, hideLoader } from '../../ui/loader.js';
import { projRows, safeNumber, formatRuDate } from '../../core/utils.js';
import { MONTH_NAMES } from '../../core/constants.js';
import { renderCharts } from './charts.js';
import { exportExcel, exportPdf } from './export.js';

let reportMode = 'self';
let lastReport = null;

// 🔑 СОХРАНЕНИЕ СОСТОЯНИЯ ФИЛЬТРОВ
function saveFiltersState() {
  try {
    const state = {
      year: document.getElementById('reportYear')?.value,
      isAllYear: document.getElementById('monthAllCb')?.checked,
      months: Array.from(document.querySelectorAll('.month-cb:checked')).map(cb => cb.value),
      actTypes: Array.from(document.querySelectorAll('.act-type-cb:checked')).map(cb => cb.value),
      project: document.getElementById('reportProject')?.value,
      employees: Array.from(document.querySelectorAll('.emp-cb:checked')).map(cb => cb.value),
      mode: reportMode
    };
    sessionStorage.setItem('reports_filters', JSON.stringify(state));
  } catch (e) {}
}

function restoreFiltersState() {
  try {
    const raw = sessionStorage.getItem('reports_filters');
    if (!raw) return false;
    const state = JSON.parse(raw);
    const container = document.getElementById('reportsContent');
    if (!container) return false;
    
    if (state.year) {
      const ySel = container.querySelector('#reportYear');
      if (ySel) ySel.value = state.year;
    }
    if (state.isAllYear) {
      const cb = container.querySelector('#monthAllCb');
      if (cb) cb.checked = true;
    }
    if (state.months && state.months.length) {
      state.months.forEach(m => {
        const cb = container.querySelector(`.month-cb[value="${m}"]`);
        if (cb) cb.checked = true;
      });
    }
    if (state.actTypes && state.actTypes.length) {
      container.querySelectorAll('.act-type-cb').forEach(cb => {
        cb.checked = state.actTypes.includes(cb.value);
      });
    }
    if (state.employees && state.employees.length) {
      container.querySelectorAll('.emp-cb').forEach(cb => {
        cb.checked = state.employees.includes(cb.value);
      });
      const lbl = container.querySelector('#empLabel');
      if (lbl) {
        if (state.employees.includes('all')) lbl.textContent = 'Все сотрудники';
        else if (state.employees.length === 1) {
          const span = container.querySelector(`.emp-cb[value="${state.employees[0]}"] span`);
          lbl.textContent = span ? span.textContent : 'Сотрудник';
        } else {
          lbl.textContent = `Выбрано: ${state.employees.length}`;
        }
      }
    }
    if (state.mode) {
      reportMode = state.mode;
      const selfBtn = container.querySelector('#reportSelfBtn');
      const mgrBtn = container.querySelector('#reportManagerBtn');
      if (selfBtn && mgrBtn) {
        if (state.mode === 'manager') {
          selfBtn.className = 'px-4 py-2 bg-gray-300 text-gray-700 rounded';
          mgrBtn.className = 'px-4 py-2 bg-blue-500 text-white rounded';
        } else {
          selfBtn.className = 'px-4 py-2 bg-blue-500 text-white rounded';
          mgrBtn.className = 'px-4 py-2 bg-gray-300 text-gray-700 rounded';
        }
      }
    }
    return true;
  } catch (e) { return false; }
}

const REPORT_ROWS = [
  { key: 'workshop',     label: 'Цех' },
  { key: 'name',         label: 'Наименование работы' },
  { key: 'request',      label: '№ заявки/ГИП' },
  { key: 'worktype',     label: 'Вид работы' },
  { key: 'status',       label: 'Статус работы' },
  { key: 'due',          label: 'Дата сдачи' },
  { key: 'code',         label: '№ проекта' },
  { key: 'designers',    label: 'ФИО проектировщика' },
  { key: 'formats',      label: 'Форматы' },
  { key: 'hours',        label: 'Закрытое время на проект' },
  { key: 'productivity', label: 'Производительность' }
];

// ========== ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ==========
function fmtTotalOf(p) {
  return p.fmt.a1 + p.fmt.check + p.fmt.change;
}

function statusOf(p) {
  if (p.status) return p.status;
  if (p.is_archived === 1) return 'Сдан';
  if (p.hours > 0 || fmtTotalOf(p) > 0) return 'В работе';
  return 'В плане';
}

export function cellValue(p, key) {
  switch (key) {
    case 'workshop': return p.workshop || '—';
    case 'name': return p.name || '—';
    case 'request': return p.request || '—';
    case 'worktype': return p.worktype || '—';
    case 'status': return statusOf(p);
    case 'due': return p.due ? formatRuDate(p.due) : (p.archived_at ? formatRuDate(p.archived_at) : '—');
    case 'code': return p.code || '—';
    case 'designers': return p.designers.length ? p.designers.join(', ') : '—';
    case 'formats': {
      const t = fmtTotalOf(p);
      if (!t) return '—';
      return 'А1: ' + p.fmt.a1.toFixed(1) + '; пров.: ' + p.fmt.check.toFixed(1) + '; изм.: ' + p.fmt.change.toFixed(1);
    }
    case 'hours': return p.hours ? p.hours.toFixed(1) + ' ч' : '—';
    case 'productivity': {
      const tt = fmtTotalOf(p);
      if (!tt || !p.hours) return '—';
      return (p.hours / tt).toFixed(1) + ' ч/ф';
    }
  }
  return '—';
}

// ========== ОТРИСОВКА СВОДКИ ==========
function renderSummary(r) {
  const f = r.fmtTotals;
  document.getElementById('reportSummary').innerHTML =
    '<div class="grid grid-cols-2 md:grid-cols-5 gap-4 text-center">' +
    '<div><div class="text-2xl font-bold">' + r.totalHours.toFixed(1) + '</div><div class="text-xs text-gray-500">Часов учтено</div></div>' +
    '<div><div class="text-2xl font-bold">' + r.norm.toFixed(0) + '</div><div class="text-xs text-gray-500">Норма часов</div></div>' +
    '<div><div class="text-2xl font-bold ' + (r.progress >= 100 ? 'text-green-600' : 'text-orange-500') + '">' + r.progress + '%</div><div class="text-xs text-gray-500">Выполнение нормы</div></div>' +
    '<div><div class="text-2xl font-bold">' + f.a1.toFixed(1) + '</div><div class="text-xs text-gray-500">Форматы А1</div></div>' +
    '<div><div class="text-2xl font-bold">' + (f.check + f.change).toFixed(1) + '</div><div class="text-xs text-gray-500">Проверено / изменений</div></div>' +
    '</div>' +
    '<div class="mt-3"><div class="w-full bg-gray-200 rounded h-3"><div class="h-3 rounded ' + (r.progress >= 100 ? 'bg-green-500' : 'bg-blue-500') + '" style="width:' + Math.min(r.progress, 100) + '%"></div></div></div>';
}

// ========== ОТРИСОВКА ТАБЛИЦЫ ==========
function renderTable(r) {
  const box = document.getElementById('reportTableContainer');
  if (!r.projects.length) { box.innerHTML = '<p class="text-gray-500">Нет проектов для отчёта</p>'; return; }
  let html = '<table class="border-collapse text-xs w-full"><thead><tr><th class="border p-2 bg-gray-100 text-left" style="min-width:190px;position:sticky;left:0;">Показатель</th>';
  r.projects.forEach(function (p) {
    html += '<th class="border p-2 bg-gray-100" style="min-width:150px">' + p.name + (p.code ? ' (' + p.code + ')' : '') + '</th>';
  });
  html += '</tr></thead><tbody>';
  REPORT_ROWS.forEach(function (row) {
    html += '<tr><td class="border p-2 bg-gray-50 font-medium" style="position:sticky;left:0;">' + row.label + '</td>';
    r.projects.forEach(function (p) {
      html += '<td class="border p-2 text-center align-top">' + cellValue(p, row.key) + '</td>';
    });
    html += '</tr>';
  });
  html += '</tbody></table>';
  html += '<div class="mt-2 text-xs text-gray-500">Производительность = затраченное время / форматы (ч/ф). Период: ' + r.periodLabel + '.</div>';
  box.innerHTML = html;
}

// ========== ПОСТРОЕНИЕ ОТЧЁТА ==========
async function buildReport() {
  showLoader('Построение отчёта...');
  try {
    const db = await getDb();
    if (!db) { hideLoader(); return; }
    
    const year = parseInt(document.getElementById('reportYear').value, 10);
    
    // Собираем выбранные месяцы
    const isAllYear = document.getElementById('monthAllCb').checked;
    const selectedMonths = Array.from(document.querySelectorAll('.month-cb:checked')).map(cb => parseInt(cb.value));
    
    // Собираем выбранные виды деятельности
    const selectedActTypes = Array.from(document.querySelectorAll('.act-type-cb:checked')).map(cb => cb.value);

    if (!isAllYear && selectedMonths.length === 0) {
      hideLoader();
      document.getElementById('reportSummary').innerHTML = '<div class="text-center text-gray-500 py-6">Выберите хотя бы один месяц.</div>';
      document.getElementById('reportTableContainer').innerHTML = '';
      return;
    }
    
    if (selectedActTypes.length === 0) {
      hideLoader();
      document.getElementById('reportSummary').innerHTML = '<div class="text-center text-gray-500 py-6">Выберите хотя бы один вид деятельности.</div>';
      document.getElementById('reportTableContainer').innerHTML = '';
      return;
    }

    const projId = document.getElementById('reportProject')?.value || '';
    // 🔑 Собираем выбранных сотрудников из чекбоксов
    let empId;
    const empCheckboxes = document.querySelectorAll('.emp-cb:checked');
    const allCb = document.querySelector('.emp-cb[value="all"]');
    if (allCb && allCb.checked) {
      empId = 'all';
    } else {
      const selected = Array.from(empCheckboxes).filter(cb => cb.value !== 'all').map(cb => cb.value);
      if (selected.length === 0 || selected.length > 1) {
        empId = 'all';
      } else {
        empId = selected[0];
      }
    }
    if (!empId) empId = reportMode === 'self' ? window.appState.currentUser.id : 'all';
    
    const user = window.appState.currentUser;
    const isManager = user && user.role === 'manager';
    const mode = (reportMode === 'manager' && isManager) ? 'manager' : 'self';

    let hasDue = false, hasStatus = false;
    try {
      const ti = db.exec('PRAGMA table_info(projects)');
      if (ti.length) {
        const cols = ti[0].values.map(r => r[1]);
        hasDue = cols.indexOf('due_date') >= 0;
        hasStatus = cols.indexOf('status') >= 0;
      }
    } catch (e) {}

    let selectCols = 'id, code, name, workshop, request_number, required_works, is_archived, archived_at';
    if (hasDue) selectCols += ', due_date';
    if (hasStatus) selectCols += ', status';

    let projQuery = 'SELECT ' + selectCols + ' FROM projects WHERE (is_internal = 0 OR activity_type = \'other\')';
    let projParams = [];
    
    // Фильтр по видам деятельности
    if (selectedActTypes.length > 0 && selectedActTypes.length < 4) {
      projQuery += ` AND activity_type IN (${selectedActTypes.map(() => '?').join(',')})`;
      projParams.push(...selectedActTypes);
    }
    
    if (projId) {
      projQuery += ' AND id = ?';
      projParams.push(projId);
    }
    projQuery += ' ORDER BY is_archived, name';

    const projectsRaw = projRows(db, projQuery, projParams);
    
    const projectsMap = projectsRaw.map(function (r) {
      return {
        id: r.id, code: r.code || '', name: r.name || '', workshop: r.workshop || '',
        request: r.request_number || '', worktype: r.required_works || '',
        is_archived: r.is_archived, archived_at: r.archived_at || '',
        due: hasDue ? (r.due_date || '') : '',
        status: hasStatus ? (r.status || '') : '',
        hours: 0, fmt: { a1: 0, check: 0, change: 0 }, designers: []
      };
    });

    // --- Время за период ---
    let dateCondition = '';
    let params = [];
    
    if (isAllYear) {
      dateCondition = "COALESCE(te.entry_date, SUBSTR(te.start_time_utc, 1, 10)) LIKE ?";
      params.push(year + '-%');
    } else {
      const monthConditions = selectedMonths.map(() => "COALESCE(te.entry_date, SUBSTR(te.start_time_utc, 1, 10)) LIKE ?").join(' OR ');
      dateCondition = `(${monthConditions})`;
      selectedMonths.forEach(m => params.push(`${year}-${String(m).padStart(2, '0')}-%`));
    }
    
    let whereClause = dateCondition + " AND te.end_time_utc IS NOT NULL";
    
    if (empId !== 'all') {
      whereClause += ' AND te.employee_id = ?';
      params.push(parseInt(empId));
    }
    const timeSql = "SELECT te.project_id, IFNULL(e.name,'') as ename, SUM((julianday(te.end_time_utc)-julianday(te.start_time_utc))*24) as hours " +
      "FROM time_entries te LEFT JOIN employees e ON e.id=te.employee_id WHERE " + whereClause +
      " GROUP BY te.project_id, te.employee_id";
    const timeRows = projRows(db, timeSql, params);
    const desSets = {};
    for (const r of timeRows) {
      const p = projectsMap.find(x => x.id === r.project_id);
      if (!p) continue;
      p.hours += safeNumber(r.hours);
      if (safeNumber(r.hours) > 0 && r.ename) {
        if (!desSets[p.id]) desSets[p.id] = new Set();
        desSets[p.id].add(r.ename);
      }
    }

    // --- Форматы за период ---
    let fmtWhere = 'year = ?';
    const fmtParams = [year];
    
    if (!isAllYear) {
      fmtWhere += ` AND month IN (${selectedMonths.map(() => '?').join(',')})`;
      fmtParams.push(...selectedMonths);
    }

    if (empId !== 'all') {
      fmtWhere += ' AND f.employee_id = ?';
      fmtParams.push(parseInt(empId));
    }
    const tables = [
      { type: 'a1', table: 'a1_formats' },
      { type: 'check', table: 'check_formats' },
      { type: 'change', table: 'change_formats' }
    ];
    for (const t of tables) {
      const sql2 = "SELECT f.project_id, IFNULL(SUM(f.quantity),0) as qty, GROUP_CONCAT(DISTINCT e.name) as enames " +
        "FROM " + t.table + " f LEFT JOIN employees e ON e.id=f.employee_id " +
        "WHERE " + fmtWhere + " GROUP BY f.project_id";
      const rows2 = projRows(db, sql2, fmtParams);
      for (const r of rows2) {
        const p = projectsMap.find(x => x.id === r.project_id);
        if (!p) continue;
        p.fmt[t.type] += safeNumber(r.qty);
        if (safeNumber(r.qty) > 0 && r.enames) {
          if (!desSets[p.id]) desSets[p.id] = new Set();
          String(r.enames).split(',').forEach(n => desSets[p.id].add(n));
        }
      }
    }

    projectsMap.forEach(p => {
      p.designers = desSets[p.id] ? Array.from(desSets[p.id]) : [];
    });

    // Фильтрация для режима "self"
    let finalProjects = projectsMap;
    if (mode === 'self') {
      const myIds = new Set();
      const myRows = projRows(db, 'SELECT project_id FROM project_members WHERE employee_id = ?', [user.id]);
      myRows.forEach(r => myIds.add(r.project_id));
      finalProjects = projectsMap.filter(p => myIds.has(p.id) || p.hours > 0 || fmtTotalOf(p) > 0);
    }

    // Формируем текстовую метку периода
    let periodLabel = year + ' г.';
    if (!isAllYear) {
      if (selectedMonths.length === 1) periodLabel = MONTH_NAMES[selectedMonths[0] - 1] + ' ' + year;
      else periodLabel = `Выбрано месяцев: ${selectedMonths.length} (${year})`;
    }

    if (finalProjects.length === 0) {
      hideLoader();
      const summaryBox = document.getElementById('reportSummary');
      if (summaryBox) {
        summaryBox.innerHTML = '<div class="text-center text-gray-500 py-6">Нет данных для отчёта за выбранный период.</div>';
      }
      const tableBox = document.getElementById('reportTableContainer');
      if (tableBox) tableBox.innerHTML = '';
      return;
    }

    const totalHours = finalProjects.reduce((s, p) => s + p.hours, 0);
    const fmtTotals = finalProjects.reduce((s, p) => {
      return { a1: s.a1 + p.fmt.a1, check: s.check + p.fmt.check, change: s.change + p.fmt.change };
    }, { a1: 0, check: 0, change: 0 });

    // Норма часов
    let norm = 0;
    if (isAllYear) {
      const schedYearRows = projRows(db, "SELECT IFNULL(SUM(work_hours),0) as sum FROM work_schedule WHERE date LIKE ?", [year + '-%']);
      norm = schedYearRows.length ? safeNumber(schedYearRows[0].sum) : 0;
    } else {
      let normSum = 0;
      for (const m of selectedMonths) {
        const ym = `${year}-${String(m).padStart(2, '0')}`;
        const schedRows = projRows(db, "SELECT IFNULL(SUM(work_hours),0) as sum FROM work_schedule WHERE date LIKE ?", [ym + '-%']);
        if (schedRows.length && schedRows[0].sum) {
          normSum += safeNumber(schedRows[0].sum);
        } else {
          // Фоллбэк, если календаря нет
          const days = new Date(year, m, 0).getDate();
          for (let d = 1; d <= days; d++) {
            const dw = new Date(year, m - 1, d).getDay();
            if (dw !== 0 && dw !== 6) normSum += 8;
          }
        }
      }
      norm = normSum;
    }

    if (empId === 'all') {
      const empRows = projRows(db, 'SELECT COUNT(*) as cnt FROM employees WHERE active = 1', []);
      const empCnt = empRows.length ? safeNumber(empRows[0].cnt) : 1;
      norm *= empCnt;
    }
    const progress = norm > 0 ? Math.round((totalHours / norm) * 100) : 0;

    lastReport = { 
      projects: finalProjects, 
      month: isAllYear ? 0 : selectedMonths[0], 
      year: year, 
      periodLabel: periodLabel,
      mode: mode, 
      totalHours: totalHours, 
      norm: norm, 
      progress: progress, 
      fmtTotals: fmtTotals 
    };
    
    renderSummary(lastReport);
    renderTable(lastReport);
    renderCharts(lastReport);
  } catch (e) {
    console.error('Ошибка построения отчёта:', e);
    hideLoader();
    await showAlert('Ошибка построения отчёта: ' + e.message, 'error');
  } finally {
    hideLoader();
  }
}

// ========== ЗАГРУЗКА ВКЛАДКИ ==========
export async function loadReportsTab() {
  const container = document.getElementById('reportsContent');
  if (!container) { console.error('[Reports] нет #reportsContent'); return; }
  const now = new Date();
  const isManager = window.appState.currentUser && window.appState.currentUser.role === 'manager';
  reportMode = isManager ? 'manager' : 'self';

  container.innerHTML =
    '<div class="flex items-center justify-between mb-4 flex-wrap gap-2">' +
      '<div class="flex space-x-2">' +
        '<button id="reportSelfBtn" class="px-4 py-2 ' + (reportMode === 'self' ? 'bg-blue-500 text-white' : 'bg-gray-300 text-gray-700') + ' rounded">Свой отчёт</button>' +
        (isManager ? '<button id="reportManagerBtn" class="px-4 py-2 ' + (reportMode === 'manager' ? 'bg-blue-500 text-white' : 'bg-gray-300 text-gray-700') + ' rounded">Отчёт руководству</button>' : '') +
      '</div>' +
    '<div class="flex items-center space-x-2 flex-wrap gap-1">' +
        
        // --- ВИДЫ ДЕЯТЕЛЬНОСТИ ---
        '<div class="relative">' +
          '<button id="actTypeDropdownBtn" class="border rounded p-2 bg-white text-gray-700 min-w-[200px] text-left flex justify-between items-center">' +
            '<span id="actTypeLabel">Все виды</span> <span>▼</span>' +
          '</button>' +
          '<div id="actTypeDropdown" class="hidden absolute top-full left-0 mt-1 bg-white border rounded shadow-lg z-50 p-2 w-full max-h-60 overflow-y-auto">' +
            '<label class="flex items-center space-x-2 p-1 hover:bg-gray-100 rounded cursor-pointer"><input type="checkbox" class="act-type-cb" value="development" checked> <span>Разработка</span></label>' +
            '<label class="flex items-center space-x-2 p-1 hover:bg-gray-100 rounded cursor-pointer"><input type="checkbox" class="act-type-cb" value="supervision" checked> <span>Авторский надзор</span></label>' +
            '<label class="flex items-center space-x-2 p-1 hover:bg-gray-100 rounded cursor-pointer"><input type="checkbox" class="act-type-cb" value="changes" checked> <span>Изменения</span></label>' +
            '<label class="flex items-center space-x-2 p-1 hover:bg-gray-100 rounded cursor-pointer"><input type="checkbox" class="act-type-cb" value="other" checked> <span>Иная деятельность</span></label>' +
          '</div>' +
        '</div>' +

        // --- МЕСЯЦЫ ---
        '<div class="relative">' +
          '<button id="monthDropdownBtn" class="border rounded p-2 bg-white text-gray-700 min-w-[200px] text-left flex justify-between items-center">' +
            '<span id="monthLabel">Текущий месяц</span> <span>▼</span>' +
          '</button>' +
          '<div id="monthDropdown" class="hidden absolute top-full left-0 mt-1 bg-white border rounded shadow-lg z-50 p-2 min-w-[200px] max-h-60 overflow-y-auto whitespace-nowrap">' +
            '<label class="flex items-center space-x-2 p-1 hover:bg-gray-100 rounded cursor-pointer font-bold border-b mb-1"><input type="checkbox" id="monthAllCb"> <span>Весь год</span></label>' +
            MONTH_NAMES.map((m, i) => `<label class="flex items-center space-x-2 p-1 hover:bg-gray-100 rounded cursor-pointer"><input type="checkbox" class="month-cb" value="${i+1}"> <span>${m}</span></label>`).join('') +
          '</div>' +
        '</div>' +

        '<select id="reportProject" class="border rounded p-2"><option value="">Все проекты</option></select>' +
        '<select id="reportYear" class="border rounded p-2"></select>' +
        (isManager ? '<div class="relative">' +
          '<button id="empDropdownBtn" class="border rounded p-2 bg-white text-gray-700 min-w-[200px] text-left flex justify-between items-center">' +
            '<span id="empLabel">Все сотрудники</span> <span>▼</span>' +
          '</button>' +
          '<div id="empDropdown" class="hidden absolute top-full left-0 mt-1 bg-white border rounded shadow-lg z-50 p-2 w-full max-h-60 overflow-y-auto">' +
            '<label class="flex items-center space-x-2 p-1 hover:bg-gray-100 rounded cursor-pointer"><input type="checkbox" class="emp-cb" value="all" checked> <span>Все сотрудники</span></label>' +
            '<div id="empCheckboxesContainer"></div>' +
          '</div>' +
        '</div>' : '') +
        '<button id="buildReportBtn" class="bg-green-500 text-white px-4 py-2 rounded">Построить</button>' +
        '<button id="exportExcelBtn" class="bg-blue-600 text-white px-4 py-2 rounded">Экспорт Excel</button>' +
        '<button id="exportPdfBtn" class="bg-red-500 text-white px-4 py-2 rounded">Экспорт PDF</button>' +
      '</div>' +
    '</div>' +
    '<div id="reportSummary" class="bg-white rounded shadow p-4 mb-4"></div>' +
    '<div class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">' +
      '<div class="bg-white rounded shadow p-4"><canvas id="chartTime" height="220"></canvas></div>' +
      '<div class="bg-white rounded shadow p-4"><canvas id="chartFormats" height="220"></canvas></div>' +
    '</div>' +
    '<div id="reportTableContainer" class="bg-white rounded shadow p-4 overflow-x-auto"></div>';

  // --- ЛОГИКА ВЫПАДАЮЩИХ СПИСКОВ ---
  const actDropdownBtn = container.querySelector('#actTypeDropdownBtn');
  const actDropdown = container.querySelector('#actTypeDropdown');
  actDropdownBtn.addEventListener('click', (e) => { e.stopPropagation(); actDropdown.classList.toggle('hidden'); });

  const monthDropdownBtn = container.querySelector('#monthDropdownBtn');
  const monthDropdown = container.querySelector('#monthDropdown');
  monthDropdownBtn.addEventListener('click', (e) => { e.stopPropagation(); monthDropdown.classList.toggle('hidden'); });

const empDropdownBtn = container.querySelector('#empDropdownBtn');
const empDropdown = container.querySelector('#empDropdown');
if (empDropdownBtn && empDropdown) {
  empDropdownBtn.addEventListener('click', (e) => { e.stopPropagation(); empDropdown.classList.toggle('hidden'); });
}

  document.addEventListener('click', (e) => {
  if (actDropdown && !actDropdown.contains(e.target) && e.target !== actDropdownBtn) actDropdown.classList.add('hidden');
  if (monthDropdown && !monthDropdown.contains(e.target) && e.target !== monthDropdownBtn) monthDropdown.classList.add('hidden');
  if (empDropdown && !empDropdown.contains(e.target) && e.target !== empDropdownBtn) empDropdown.classList.add('hidden');
  });

  // 🔑 Логика чекбоксов сотрудников
  const updateEmpLabel = () => {
    const allCb = container.querySelector('.emp-cb[value="all"]');
    const checked = Array.from(container.querySelectorAll('.emp-cb:not([value="all"]):checked')).map(cb => cb.value);
    if (allCb.checked || checked.length === 0) {
      container.querySelector('#empLabel').textContent = 'Все сотрудники';
    } else if (checked.length === 1) {
      const emp = checked[0];
      const label = container.querySelector(`.emp-cb[value="${emp}"] span`)?.textContent || 'Сотрудник';
      container.querySelector('#empLabel').textContent = label;
    } else {
      container.querySelector('#empLabel').textContent = `Выбрано: ${checked.length}`;
    }
  };

  container.querySelectorAll('.emp-cb').forEach(cb => {
    cb.addEventListener('change', function() {
      if (this.value === 'all') {
        container.querySelectorAll('.emp-cb:not([value="all"])').forEach(c => c.checked = false);
        this.checked = true;
      } else {
        const allCb = container.querySelector('.emp-cb[value="all"]');
        if (allCb) allCb.checked = false;
      }
      updateEmpLabel();
      saveFiltersState();
      buildReport();
    });
  });

  // Обновление текста на кнопке "Виды деятельности"
  const updateActTypeLabel = () => {
    const checked = Array.from(container.querySelectorAll('.act-type-cb:checked')).map(cb => cb.value);
    if (checked.length === 4) container.querySelector('#actTypeLabel').textContent = 'Все виды';
    else if (checked.length === 0) container.querySelector('#actTypeLabel').textContent = 'Не выбрано';
    else container.querySelector('#actTypeLabel').textContent = `Выбрано: ${checked.length}`;
  };

  container.querySelectorAll('.act-type-cb').forEach(cb => {
    cb.addEventListener('change', () => {
      updateActTypeLabel();
      updateProjectList();
      saveFiltersState();
      buildReport();
    });
  });

  // Обновление текста на кнопке "Месяцы"
  const updateMonthLabel = () => {
    const checked = Array.from(container.querySelectorAll('.month-cb:checked')).map(cb => parseInt(cb.value));
    if (container.querySelector('#monthAllCb').checked) {
      container.querySelector('#monthLabel').textContent = 'Весь год';
    } else if (checked.length === 0) {
      container.querySelector('#monthLabel').textContent = 'Не выбрано';
    } else if (checked.length === 1) {
      container.querySelector('#monthLabel').textContent = MONTH_NAMES[checked[0] - 1];
    } else {
      container.querySelector('#monthLabel').textContent = `Выбрано: ${checked.length}`;
    }
  };

  // Обработчик "Весь год"
  container.querySelector('#monthAllCb').addEventListener('change', function() {
    container.querySelectorAll('.month-cb').forEach(cb => cb.checked = false);
    updateMonthLabel();
    saveFiltersState();
    buildReport();
  });

  // Обработчики месяцев
  container.querySelectorAll('.month-cb').forEach(cb => {
    cb.addEventListener('change', function() {
      if (this.checked) container.querySelector('#monthAllCb').checked = false;
      updateMonthLabel();
      saveFiltersState();
      buildReport();
    });
  });

  // 🔑 Восстанавливаем сохранённые фильтры ИЛИ ставим текущий месяц
  const restored = restoreFiltersState();
  if (!restored) {
    const currentMonthCb = container.querySelector(`.month-cb[value="${now.getMonth() + 1}"]`);
    if (currentMonthCb) currentMonthCb.checked = true;
  }
  updateMonthLabel();
  updateActTypeLabel();

  const ySel = container.querySelector('#reportYear');
  let years = '';
  for (let y = 0; y < 6; y++) years += '<option value="' + (now.getFullYear() - y) + '">' + (now.getFullYear() - y) + '</option>';
  ySel.innerHTML = years;

  // ============================================================
  // ЗАПОЛНЕНИЕ СПИСКА ПРОЕКТОВ (динамически от чекбоксов)
  // ============================================================
  const db = await getDb();
  let allProjs = [];
  
  if (db) {
    // Заполняем сотрудников
    if (isManager) {
      const empContainer = container.querySelector('#empCheckboxesContainer');
      if (empContainer) {
        const emps = projRows(db, "SELECT id, name FROM employees WHERE active = 1 ORDER BY name", []);
        empContainer.innerHTML = emps.map(e => 
          `<label class="flex items-center space-x-2 p-1 hover:bg-gray-100 rounded cursor-pointer">` +
          `<input type="checkbox" class="emp-cb" value="${e.id}"> <span>${e.name}</span></label>`
        ).join('');
      }
    }

    allProjs = projRows(db, "SELECT id, name, activity_type FROM projects WHERE is_archived = 0 ORDER BY name", []);
  }

  const updateProjectList = () => {
    const projSel = container.querySelector('#reportProject');
    if (!projSel) return;
    
    const selectedTypes = Array.from(container.querySelectorAll('.act-type-cb:checked')).map(cb => cb.value);
    projSel.innerHTML = '<option value="">Все проекты</option>';
    
    const filtered = allProjs.filter(p => selectedTypes.includes(p.activity_type));
    filtered.forEach(p => { 
      projSel.innerHTML += `<option value="${p.id}">${p.name}</option>`; 
    });
  };
  
  updateProjectList(); // Первичное заполнение

  // --- Обработчики кнопок ---
  if (container.querySelector('#reportProject')) container.querySelector('#reportProject').addEventListener('change', () => { saveFiltersState(); buildReport(); }); 
  if (container.querySelector('#reportEmployee')) container.querySelector('#reportEmployee').addEventListener('change', buildReport);

  container.querySelector('#reportSelfBtn').addEventListener('click', function () { 
    reportMode = 'self';
    this.className = 'px-4 py-2 bg-blue-500 text-white rounded';
    const mb = container.querySelector('#reportManagerBtn');
    if (mb) mb.className = 'px-4 py-2 bg-gray-300 text-gray-700 rounded';
    buildReport(); 
  });
  
  const mBtn = container.querySelector('#reportManagerBtn');
  if (mBtn) {
    mBtn.addEventListener('click', function () { 
      reportMode = 'manager';
      this.className = 'px-4 py-2 bg-blue-500 text-white rounded';
      const sb = container.querySelector('#reportSelfBtn');
      if (sb) sb.className = 'px-4 py-2 bg-gray-300 text-gray-700 rounded';
      buildReport(); 
    });
  }
  
  ySel.addEventListener('change', buildReport);
  container.querySelector('#buildReportBtn').addEventListener('click', buildReport);
  container.querySelector('#exportExcelBtn').addEventListener('click', () => exportExcel(lastReport));
  container.querySelector('#exportPdfBtn').addEventListener('click', () => exportPdf(lastReport));

  await buildReport();
}