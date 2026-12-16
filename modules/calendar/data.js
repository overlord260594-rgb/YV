// src/modules/calendar/data.js
// Работа с данными для календаря – добавлена фильтрация по стадиям

import { getDb } from '../../core/db.js';
import { safeNumber, daysInMonth, padZero } from '../../core/utils.js';

// ========== ЗАГРУЗКА ТИПОВ РАБОТ ==========
export async function loadWorkCategories() {
  const db = await getDb();
  if (!db) return { colors: {}, names: {} };
  const colors = {};
  const names = {};
  const stmt = db.prepare("SELECT id, name, color, is_frequent FROM work_categories WHERE is_active = 1 ORDER BY is_frequent DESC, sort_order");
  stmt.bind([]);
  while (stmt.step()) {
    const row = stmt.getAsObject();
    colors[row.id] = row.color || '#CCCCCC';
    names[row.id] = row.name;
  }
  stmt.free();
  return { colors, names };
}

// ========== ПОЛУЧЕНИЕ ПРОЕКТОВ С ВНУТРЕННИМИ ==========
export function getAvailableProjects(db, empId) {
  // Получаем все проекты, где сотрудник участвует со статусом active
  const stmt = db.prepare(`
    SELECT DISTINCT p.id, p.name, p.is_internal, p.activity_type
    FROM projects p
    JOIN project_members pm ON p.id = pm.project_id
    WHERE p.is_archived = 0
      AND pm.employee_id = ?
      AND pm.employee_status = 'active'
      AND p.id NOT IN (5, 6)
      AND (p.is_break IS NULL OR p.is_break = 0)
    ORDER BY p.is_internal DESC, p.name
  `);
  stmt.bind([empId]);
  const projects = [];
  while (stmt.step()) {
    const row = stmt.getAsObject();
    projects.push({
      id: row.id,
      name: row.name,
      is_internal: row.is_internal,
      activity_type: row.activity_type || 'development'
    });
  }
  stmt.free();

  // Добавляем внутренние проекты (только Оперативка, Перерыв не учитывается в табеле)
  const internalIds = [6];
  for (const id of internalIds) {
    const nameStmt = db.prepare("SELECT name FROM projects WHERE id = ?");
    nameStmt.bind([id]);
    let name = 'Оперативка';
    if (nameStmt.step()) name = nameStmt.getAsObject().name;
    nameStmt.free();
    if (!projects.some(p => p.id === id)) {
      projects.push({ id: id, name: name, is_internal: 1, activity_type: 'other' });
    }
  }

  // Сортировка: внутренние сверху, потом по алфавиту
  projects.sort((a, b) => {
    if (a.is_internal && !b.is_internal) return -1;
    if (!a.is_internal && b.is_internal) return 1;
    return a.name.localeCompare(b.name);
  });

  return projects;
}

// ========== КЭШ (с учётом employeeId) ==========
let cache = {
  employeeId: null,
  projects: null,
  entries: null,
  absences: null,
  workSchedule: null,
  year: null,
  month: null
};

export function getCache() { return cache; }
export function setCache(newCache) { cache = newCache; }

export function clearCache() {
  cache = {
    employeeId: null,
    projects: null,
    entries: null,
    absences: null,
    workSchedule: null,
    year: null,
    month: null
  };
  console.log('[Calendar] Кэш данных сброшен');
}

export async function fetchData(year, month, employeeId) {
  const db = await getDb();
  if (!db) return null;

  if (cache.year === year && cache.month === month && cache.employeeId === employeeId && cache.projects !== null) {
    return cache;
  }

  const projects = getAvailableProjects(db, employeeId);
  const entries = getEntriesForMonth(db, employeeId, year, month);
  const absences = getAbsencesForMonth(db, employeeId, year, month);
  const workSchedule = getWorkScheduleForMonth(db, year, month);

  cache = { employeeId, projects, entries, absences, workSchedule, year, month };
  return cache;
}

// ========== ЗАПРОСЫ К БД (исправленные) ==========
function getEntriesForMonth(db, empId, year, month) {
  const startDate = `${year}-${padZero(month)}-01`;
  const endDate = `${year}-${padZero(month)}-${daysInMonth(year, month)}`;

  const sql = `
    SELECT te.project_id, 
           COALESCE(te.entry_date, SUBSTR(te.start_time_utc, 1, 10)) as entry_date, 
           te.work_category_id,
           (strftime('%s', te.end_time_utc) - strftime('%s', te.start_time_utc)) / 3600.0 as hours,
           te.note
    FROM time_entries te
    JOIN projects p ON p.id = te.project_id
    WHERE te.employee_id = ?
      AND COALESCE(te.entry_date, SUBSTR(te.start_time_utc, 1, 10)) BETWEEN ? AND ?
      AND te.end_time_utc IS NOT NULL
      AND (p.is_break IS NULL OR p.is_break = 0)
      AND p.id != 5
  `;
  const stmt = db.prepare(sql);
  stmt.bind([empId, startDate, endDate]);

  const entries = {};
  while (stmt.step()) {
    const row = stmt.getAsObject();
    const projId = row.project_id;
    const dateStr = row.entry_date;
    if (!dateStr) continue;
    
    const day = parseInt(dateStr.split('-')[2], 10);
    if (isNaN(day)) continue;

    const catId = row.work_category_id;
    const hours = safeNumber(row.hours);
    const note = row.note || '';

    if (!entries[projId]) entries[projId] = {};
    if (!entries[projId][day]) entries[projId][day] = {};

    // ВАЖНО: суммируем часы и объединяем комментарии
    if (!entries[projId][day][catId]) {
      entries[projId][day][catId] = { hours: 0, comment: '' };
    }
    entries[projId][day][catId].hours += hours;
    
    if (note) {
      entries[projId][day][catId].comment = entries[projId][day][catId].comment
        ? `${entries[projId][day][catId].comment}; ${note}`
        : note;
    }
  }
  stmt.free();
  return entries;
}

function getAbsencesForMonth(db, empId, year, month) {
  const startDate = `${year}-${padZero(month)}-01`;
  const endDate = `${year}-${padZero(month)}-${daysInMonth(year, month)}`;
  const stmt = db.prepare(`SELECT id, absence_type, start_date, end_date, hours FROM absences 
    WHERE employee_id = ? AND start_date <= ? AND end_date >= ?`);
  stmt.bind([empId, endDate, startDate]);
  const result = [];
  while (stmt.step()) {
    const row = stmt.getAsObject();
    result.push({
      id: row.id,
      type: row.absence_type,
      start_date: row.start_date,
      end_date: row.end_date,
      hours: row.hours
    });
  }
  stmt.free();
  return result;
}

function getWorkScheduleForMonth(db, year, month) {
  const startDate = `${year}-${padZero(month)}-01`;
  const endDate = `${year}-${padZero(month)}-${daysInMonth(year, month)}`;
  const stmt = db.prepare(`SELECT date, day_type, work_hours FROM work_schedule WHERE date BETWEEN ? AND ?`);
  stmt.bind([startDate, endDate]);
  const schedule = {};
  while (stmt.step()) {
    const row = stmt.getAsObject();
    const dateStr = row.date;
    const day = parseInt(dateStr.split('-')[2]);
    schedule[day] = { day_type: row.day_type, work_hours: row.work_hours };
  }
    stmt.free();
  const numDays = daysInMonth(year, month);
  for (let d = 1; d <= numDays; d++) {
    if (!schedule[d]) {
      schedule[d] = { day_type: 'working', work_hours: 8 };
    }
  }
  return schedule;
}

// Подписка на событие синхронизации — сбрасываем кэш при импорте данных
if (window.api && window.api.onSyncImported && !window._calendarSyncHandlerInited) {
  window.api.onSyncImported(() => {
    console.log('[Calendar] Получено событие sync:imported — сбрасываем кэш');
    clearCache();
  });
  window._calendarSyncHandlerInited = true;
}