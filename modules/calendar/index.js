// src/modules/calendar/index.js
// Точка входа модуля «Календарь» – только навигация и рендер

import { getDb } from '../../core/db.js';
import { showAlert } from '../../ui/modal.js';
import { showLoader, hideLoader } from '../../ui/loader.js';
import { getCurrentUser } from '../../core/auth.js';
import { getMonthName, daysInMonth, padZero, dateStr } from '../../core/utils.js';

import { loadWorkCategories, fetchData, getAvailableProjects, clearCache } from './data.js';
import { openEditDialog, openAddAbsenceDialog } from './dialogs.js';
import { togglePinProject, loadPinnedProjects } from './pinned.js';

// Состояние
let currentYear = new Date().getFullYear();
let currentMonth = new Date().getMonth() + 1;
let employeeId = null;
let workCategoryNames = {};
let workCategoryColors = {};
let currentPage = 0; // Оставлено для совместимости с другими функциями
let totalProjects = 0;

// Кэш
let cache = {
  projects: null,
  entries: null,
  absences: null,
  workSchedule: null,
  year: null,
  month: null
};

// ========== ОТРИСОВКА КАЛЕНДАРЯ ==========
export async function renderCalendar() {
  console.log('🔄 Рендеринг календаря...');
  const container = document.getElementById('timerContent');
  const year = currentYear;
  const month = currentMonth;
  
  // ВАЖНО: numDays объявлена здесь, до использования в циклах
  const numDays = daysInMonth(year, month);

  const user = getCurrentUser();
  if (!user) {
    container.innerHTML = '<div class="text-center text-gray-500 p-8">Выберите сотрудника для входа</div>';
    return;
  }
  employeeId = user.id;

  // Загружаем данные
  const data = await fetchData(year, month, employeeId);
  if (!data) {
    container.innerHTML = '<div class="text-red-500 p-4">Ошибка: база данных не загружена</div>';
    return;
  }

  const { projects, entries, absences, workSchedule } = data;

  // ===== ПОДСЧЕТ ВНЕСЕННЫХ ЧАСОВ ПО ДНЯМ (для шапки) =====
  const dayTotals = {};
  for (const proj of projects) {
    const projId = proj.id;
    for (let d = 1; d <= numDays; d++) {
      const dayEntries = entries[projId]?.[d] || {};
      for (const catId in dayEntries) {
        dayTotals[d] = (dayTotals[d] || 0) + (dayEntries[catId].hours || 0);
      }
    }
  }

  const db = await getDb();

  const pinnedProjects = window.appState.pinnedProjects || [];
  const sortedProjects = projects.sort((a, b) => {
    if (a.is_internal && !b.is_internal) return -1;
    if (!a.is_internal && b.is_internal) return 1;
    const aPinned = pinnedProjects.includes(a.id);
    const bPinned = pinnedProjects.includes(b.id);
    if (aPinned && !bPinned) return -1;
    if (!aPinned && bPinned) return 1;
    return a.name.localeCompare(b.name);
  });

  totalProjects = sortedProjects.length;
  const pageProjects = sortedProjects; // Выводим все проекты сразу, без пагинации

  const today = new Date();
  const todayStr = dateStr(today.getFullYear(), today.getMonth() + 1, today.getDate());

  let html = `
    <div class="calendar-controls flex items-center justify-between mb-4">
      <div>
        <button id="prevYearBtn" class="px-3 py-1 bg-gray-200 rounded hover:bg-gray-300">◀◀</button>
        <button id="prevMonthBtn" class="px-3 py-1 bg-gray-200 rounded hover:bg-gray-300 ml-1">◀</button>
        <button id="todayBtn" class="px-3 py-1 bg-blue-500 text-white rounded hover:bg-blue-600 ml-1">Сегодня</button>
        <button id="nextMonthBtn" class="px-3 py-1 bg-gray-200 rounded hover:bg-gray-300 ml-1">▶</button>
        <button id="nextYearBtn" class="px-3 py-1 bg-gray-200 rounded hover:bg-gray-300 ml-1">▶▶</button>
        <span class="ml-4 text-lg font-bold">${getMonthName(month)} ${year}</span>
        <span class="ml-2 text-sm text-gray-500">(${totalProjects} проектов)</span>
      </div>
      <div>
        <button id="refreshCalendarBtn" class="px-3 py-1 bg-green-500 text-white rounded hover:bg-green-600">Обновить</button>
        <button id="launchTtFromCalendarBtn" class="px-3 py-1 bg-purple-500 text-white rounded hover:bg-purple-600 ml-2">Открыть TimeTracker</button>
        <button id="addAbsenceBtn" class="px-3 py-1 bg-red-500 text-white rounded hover:bg-red-600 ml-2">➕ Отсутствие</button>
      </div>
    </div>
    <div class="legend flex flex-wrap items-center text-xs mb-2">
      <span class="mr-2 font-semibold">Типы работ:</span>
      ${Object.entries(workCategoryNames).map(([id, name]) => {
        const color = workCategoryColors[id] || '#CCCCCC';
        return `<span class="inline-flex items-center mr-2">
          <span class="inline-block w-3 h-3 mr-1" style="background-color: ${color}; border:1px solid #999;"></span>${name}
        </span>`;
      }).join('')}
      <span class="ml-2 inline-flex items-center"><span class="inline-block w-3 h-3 mr-1" style="background-color:#FFCDD2; border:1px solid #999;"></span>Отсутствие</span>
      <span class="ml-2 inline-flex items-center"><span class="inline-block w-3 h-3 mr-1" style="background-color:#F3F4F6; border:1px solid #999;"></span>Нерабочий день</span>
    </div>
    <div class="calendar-table-wrapper overflow-x-auto">
      <table class="calendar-table w-full border-collapse text-sm">
        <thead>
          <tr>
            <th class="border p-1 bg-gray-100 sticky left-0" style="min-width:150px;">Проект</th>
            <th class="border p-1 bg-gray-100 text-center" style="min-width:80px;">Всего (ч)</th>`;

  const dayNames = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  for (let d = 1; d <= numDays; d++) {
    const dateObj = new Date(year, month - 1, d);
    const weekday = dateObj.getDay();
    const dayName = dayNames[weekday === 0 ? 6 : weekday - 1];
    const isToday = (year === today.getFullYear() && month === today.getMonth() + 1 && d === today.getDate());
    const workInfo = workSchedule[d] || { work_hours: 8, day_type: 'working' };
    
    const entered = dayTotals[d] || 0;
    const planned = workInfo.work_hours;
    
    let displayHours = '';
    if (planned === 0 && entered === 0) {
      displayHours = workInfo.day_type === 'holiday' ? 'П' : workInfo.day_type === 'weekend' ? 'В' : '0';
    } else if (planned === 0 && entered > 0) {
      displayHours = `${entered.toFixed(1)}/0`;
    } else {
      displayHours = `${entered > 0 ? entered.toFixed(1) : '0'}/${planned}`;
    }

    html += `<th class="border p-1 text-center ${isToday ? 'bg-yellow-100' : 'bg-gray-50'}" style="min-width:50px;">
      <div>${d}</div>
      <div class="text-xs text-gray-500">${dayName}</div>
      <div class="text-xs ${planned === 0 ? 'text-red-500' : ''} font-semibold">${displayHours}</div>
    </th>`;
  }
  html += `</tr></thead><tbody>`;

  for (const proj of pageProjects) {
    const projId = proj.id;
    const projName = proj.name;
    const isInternal = proj.is_internal === 1;
    const isPinned = pinnedProjects.includes(projId);

    // Определяем тип деятельности и его оформление
    const activityType = proj.activity_type || 'development';
    const activityLabels = {
      development: 'Разработка',
      supervision: 'Авторский надзор',
      changes: 'Изменения',
      other: 'Иная деятельность'
    };
    const activityColors = {
      development: '#f97316',
      supervision: '#10b981',
      changes: '#3b82f6',
      other: '#6b7280'
    };
    const activityLabel = activityLabels[activityType] || 'Разработка';
    const activityColor = activityColors[activityType] || '#6b7280';

    // Формируем отображаемое имя: для всех типов показываем тип в скобках
    const displayName = `${projName} (${activityLabel})`;

    let totalHours = 0;
    const totalByCategory = {};
    for (let d = 1; d <= numDays; d++) {
      const dayEntries = entries[projId]?.[d] || {};
      for (const catId in dayEntries) {
        const h = dayEntries[catId].hours || 0;
        totalHours += h;
        totalByCategory[catId] = (totalByCategory[catId] || 0) + h;
      }
    }
    const totalDisplay = totalHours > 0 ? totalHours.toFixed(1) : '';

    let tooltipLines = '';
    if (totalHours > 0) {
      const sortedCats = Object.keys(totalByCategory)
        .map(id => parseInt(id))
        .filter(id => !isNaN(id))
        .sort((a, b) => (totalByCategory[b] || 0) - (totalByCategory[a] || 0));
      tooltipLines = sortedCats.map(catId => {
        const name = workCategoryNames[catId] || `Категория ${catId}`;
        const color = workCategoryColors[catId] || '#CCCCCC';
        const hours = (totalByCategory[catId] || 0).toFixed(1);
        return `<div class="flex items-center justify-between space-x-2">
          <span class="inline-flex items-center">
            <span class="inline-block w-2.5 h-2.5 rounded-sm mr-1.5" style="background-color:${color};"></span>
            <span>${name}</span>
          </span>
          <span class="font-semibold">${hours} ч</span>
        </div>`;
      }).join('');
    } else {
      tooltipLines = '<div class="text-gray-400 text-xs">Нет учтённого времени</div>';
    }

    const tooltipData = encodeURIComponent(JSON.stringify({
      total: totalHours.toFixed(1),
      content: tooltipLines
    }));

    // Оформление: проектная — крупный цветной жирный, иная — мелкий голубой
    const nameClass = isInternal 
      ? 'text-xs text-blue-400'
      : 'font-bold text-sm';
    const nameStyle = isInternal 
      ? '' 
      : `color: ${activityColor};`;

    html += `<tr>
      <td class="border p-1 sticky left-0 bg-white flex flex-col items-start" style="border-left: 4px solid ${activityColor} !important;">
        <div class="flex items-center w-full">
          <span class="project-pin ${isPinned ? 'text-yellow-500' : 'text-gray-300'} cursor-pointer mr-1" data-project-id="${projId}" title="Закрепить/открепить">★</span>
          <span class="${nameClass}" style="${nameStyle}">${displayName}</span>
        </div>
      </td>
      <td class="border p-1 text-center font-semibold total-cell" data-tooltip="${tooltipData}" style="cursor: help; vertical-align:middle;">${totalDisplay}</td>
    `;

    for (let d = 1; d <= numDays; d++) {
      const dateStr = `${year}-${padZero(month)}-${padZero(d)}`;
      const isToday = (dateStr === todayStr);
      const workInfo = workSchedule[d] || { work_hours: 8, day_type: 'working' };
      const isNonWork = workInfo.work_hours === 0;
      const isAbsence = absences.some(a => dateStr >= a.start_date && dateStr <= a.end_date);
      const dayEntries = entries[projId]?.[d] || {};
      const items = [];
      for (const catId in dayEntries) {
        const entry = dayEntries[catId];
        items.push({ categoryId: catId, hours: entry.hours, comment: entry.comment || '' });
      }

      let cellContent = '';
      let cellStyle = '';
      let cellTooltip = '';

      if (items.length > 0) {
        const maxRows = 4;
        const maxCols = 2;
        let gridHtml = '<div class="grid grid-cols-2 gap-0.5 w-full h-full" style="font-size:8px;">';
        items.slice(0, maxRows * maxCols).forEach((item) => {
          const color = workCategoryColors[item.categoryId] || '#64748b';
          const hoursStr = Number(item.hours || 0).toFixed(1);
          gridHtml += `<div class="text-center text-white rounded-sm" style="background-color:${color}; padding:1px 0;">${hoursStr}</div>`;
          cellTooltip += `${workCategoryNames[item.categoryId] || item.categoryId}: ${hoursStr}ч${item.comment ? ' ('+item.comment+')' : ''}\n`;
        });
        if (items.length > maxRows * maxCols) {
          gridHtml += `<div class="text-center text-gray-500 text-xs">+${items.length - maxRows * maxCols}</div>`;
        }
        gridHtml += '</div>';
        cellContent = gridHtml;
        if (isAbsence) {
          cellStyle = 'padding:1px; border: 2px solid #ef4444;';
          cellTooltip = '⚠️ День отсутствия + работа\n' + cellTooltip;
        } else if (isNonWork) {
          cellStyle = 'padding:1px; border: 2px solid #9ca3af;';
          cellTooltip = '📅 Нерабочий день + работа\n' + cellTooltip;
        } else {
          cellStyle = 'padding:1px;';
        }
      } else if (isAbsence) {
        cellStyle = 'background-color: #FFCDD2;';
        cellContent = '❌';
        cellTooltip = 'Отсутствие';
      } else if (isNonWork) {
        cellStyle = '';
        cellContent = '';
      } else {
        cellStyle = 'background-color: var(--bg-cell);';
        cellContent = '';
      }

      const clickData = { projectId: projId, date: dateStr, isNonWork, isAbsence };
      const weekendClass = isNonWork ? 'weekend-cell' : '';
      html += `<td class="border p-0 text-center cell-clickable ${weekendClass}" style="${cellStyle} ${isToday ? 'border: 2px solid #facc15;' : ''} padding:2px; vertical-align:top;" data-click='${JSON.stringify(clickData)}' title="${cellTooltip}">${cellContent}</td>`;
    }
    html += `</tr>`;
  }

  html += `</tbody></table></div>`;

  // Сохраняем скролл
  const oldWrapper = container.querySelector('.calendar-table-wrapper');
  const oldScrollLeft = oldWrapper ? oldWrapper.scrollLeft : 0;
  const oldScrollTop = oldWrapper ? oldWrapper.scrollTop : 0;

  container.innerHTML = html;

  // Восстанавливаем скролл
  const newWrapper = container.querySelector('.calendar-table-wrapper');
  if (newWrapper) {
    newWrapper.scrollLeft = oldScrollLeft;
    newWrapper.scrollTop = oldScrollTop;
  }

  // Обработчики событий
  container.querySelectorAll('.cell-clickable').forEach(el => {
    el.addEventListener('click', function(e) {
      const data = JSON.parse(this.dataset.click);
      openEditDialog(data.projectId, data.date, data.isAbsence, data.isNonWork);
    });
  });

  container.querySelectorAll('.project-pin').forEach(el => {
    el.addEventListener('click', function(e) {
      e.stopPropagation();
      const projectId = parseInt(this.dataset.projectId);
      togglePinProject(projectId);
    });
  });

  // Tooltip
  const oldTooltip = document.getElementById('totalTooltip');
  if (oldTooltip) oldTooltip.remove();

  let totalTooltip = null;
  container.querySelectorAll('.total-cell').forEach(cell => {
    cell.addEventListener('mouseenter', function() {
      const data = JSON.parse(decodeURIComponent(this.dataset.tooltip));
      if (!totalTooltip) {
        totalTooltip = document.createElement('div');
        totalTooltip.id = 'totalTooltip';
        totalTooltip.className = 'fixed z-[99999] bg-white border border-gray-300 rounded-lg shadow-xl p-3 text-sm pointer-events-none';
        totalTooltip.style.maxWidth = '320px';
        totalTooltip.style.transition = 'opacity 0.15s';
        document.body.appendChild(totalTooltip);
      }
      totalTooltip.innerHTML = `
        <div class="font-bold text-gray-800 mb-2 pb-1 border-b">
          📊 Итого за месяц: <span class="text-blue-600">${data.total} ч</span>
        </div>
        <div class="space-y-1">${data.content}</div>
      `;
      totalTooltip.style.opacity = '0';
      totalTooltip.style.display = 'block';

      const rect = this.getBoundingClientRect();
      let left = rect.right + 8;
      let top = rect.top;
      if (left + 320 > window.innerWidth) {
        left = rect.left - 328;
      }
      if (top + 200 > window.innerHeight) {
        top = Math.max(8, window.innerHeight - 220);
      }
      totalTooltip.style.left = left + 'px';
      totalTooltip.style.top = top + 'px';
      requestAnimationFrame(() => { totalTooltip.style.opacity = '1'; });
    });

    cell.addEventListener('mouseleave', function() {
      if (totalTooltip) {
        totalTooltip.style.opacity = '0';
        setTimeout(() => {
          if (totalTooltip) {
            totalTooltip.style.display = 'none';
          }
        }, 150);
      }
    });
  });

  // Кнопки управления
  document.getElementById('prevYearBtn').addEventListener('click', () => changeMonth(-12));
  document.getElementById('prevMonthBtn').addEventListener('click', () => changeMonth(-1));
  document.getElementById('nextMonthBtn').addEventListener('click', () => changeMonth(1));
  document.getElementById('nextYearBtn').addEventListener('click', () => changeMonth(12));
  document.getElementById('todayBtn').addEventListener('click', goToToday);
  document.getElementById('refreshCalendarBtn').addEventListener('click', () => {
    currentPage = 0;
    clearCache();
    renderCalendar();
  });
  document.getElementById('launchTtFromCalendarBtn').addEventListener('click', () => {
    if (window.launchTimeTracker) window.launchTimeTracker();
  });
  document.getElementById('addAbsenceBtn').addEventListener('click', openAddAbsenceDialog);
}

// ========== НАВИГАЦИЯ ==========
function changeMonth(delta) {
  let newMonth = currentMonth + delta;
  let newYear = currentYear;
  while (newMonth < 1) { newMonth += 12; newYear -= 1; }
  while (newMonth > 12) { newMonth -= 12; newYear += 1; }
  currentMonth = newMonth;
  currentYear = newYear;
  currentPage = 0;
  clearCache();
  renderCalendar();
}

function goToToday() {
  const today = new Date();
  currentYear = today.getFullYear();
  currentMonth = today.getMonth() + 1;
  currentPage = 0;
  clearCache();
  renderCalendar();
}

// ========== АВТООБНОВЛЕНИЕ ПРИ ФОКУСЕ ==========
function setupAutoRefresh() {
  if (window._timerAutoRefreshInit) return;
  window._timerAutoRefreshInit = true;
  window.addEventListener('focus', () => {
    const timerTab = document.getElementById('tab-timer');
    if (timerTab && !timerTab.classList.contains('hidden')) {
      clearCache();
      renderCalendar();
    }
  });
}

// ========== ОСНОВНАЯ ФУНКЦИЯ ЗАГРУЗКИ ВКЛАДКИ ==========
export async function loadTimerTab() {
  console.log(' Загрузка вкладки Учёт времени (календарь)');
  
  const user = getCurrentUser();
  if (!user) {
    console.warn('⚠️ Пользователь не выбран, загрузка таймера отменена');
    const container = document.getElementById('timerContent');
    if (container) {
      container.innerHTML = '<div class="text-center text-gray-500 p-8">Выберите сотрудника для входа</div>';
    }
    return;
  }
  employeeId = user.id;

  // Загружаем категории
  const categories = await loadWorkCategories();
  workCategoryNames = categories.names;
  workCategoryColors = categories.colors;

  await loadPinnedProjects();
  console.log('✅ Категории работ загружены');
  currentPage = 0;
  clearCache();
  renderCalendar();
  setupAutoRefresh();
}