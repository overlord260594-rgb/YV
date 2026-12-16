// src/modules/projects/utils.js
// Общие утилиты и константы для модуля проектов

// ========== ТИПЫ ДЕЯТЕЛЬНОСТИ ==========
export const ACTIVITY_TYPES = {
  development: { label: 'Разработка', color: '#f97316', tooltip: 'Для вновь разрабатываемых проектов' },
  supervision: { label: 'Авторский надзор', color: '#10b981', tooltip: 'Сопровождение проекта после разработки КД' },
  changes:     { label: 'Изменения', color: '#3b82f6', tooltip: 'Внесение изменений в проекты / Извещение об изменении' },
  other:       { label: 'Иная деятельность', color: '#6b7280', tooltip: 'Непроектная деятельность' }
};

export function getActivityLabel(type) {
  return ACTIVITY_TYPES[type]?.label || 'Неизвестно';
}

export function getActivityColor(type) {
  return ACTIVITY_TYPES[type]?.color || '#6b7280';
}

// ========== УТИЛИТА ДЛЯ МАППИНГА ПРОЕКТА ==========
export function mapProj(r) {
  if (!r) return null;
  return {
    id: r.id,
    code: r.code || '',
    name: r.name || '',
    activity_type: r.activity_type || 'development',
    parent_project_id: r.parent_project_id || null,
    change_card_number: r.change_card_number || '',
    change_card_date: r.change_card_date || '',
    aggregate: r.aggregate || '',
    request_number: r.request_number || '',
    production: r.production || '',
    workshop: r.workshop || '',
    workshop_rep: r.workshop_rep || '',
    required_works: r.required_works || '',
    due_date: r.due_date || '',
    status: r.status || 'В работе',
    is_internal: r.is_internal || 0,
    is_archived: r.is_archived || 0,
    archived_at: r.archived_at || null,
    created_by: r.created_by || null,
    created_at: r.created_at || ''
  };
}

// ========== ПОДСЧЁТ ЧАСОВ ПО ПРОЕКТУ (через категории – для общей суммы) ==========
export function hoursSumForProject(db, projectId, employeeId = null) {
  // Используем тот же подход, что и в hoursByCategoryForProject, чтобы гарантировать согласованность.
  // Но проще суммировать из категорий в вызывающем коде (см. card.js).
  // Оставляем эту функцию для обратной совместимости, но она не используется в card.js после исправления.
  let sql = `
    SELECT COALESCE(SUM((julianday(datetime(end_time_utc)) - julianday(datetime(start_time_utc))) * 24), 0)
    FROM time_entries
    WHERE project_id = ? AND end_time_utc IS NOT NULL
  `;
  const params = [projectId];
  if (employeeId !== null) {
    sql += ' AND employee_id = ?';
    params.push(employeeId);
  }
  const stmt = db.prepare(sql);
  stmt.bind(params);
  let sum = 0;
  if (stmt.step()) {
    const val = stmt.get(0);
    sum = (val === null || val === undefined) ? 0 : Number(val);
  }
  stmt.free();
  return sum;
}

// ========== РАЗБИВКА ЧАСОВ ПО КАТЕГОРИЯМ ==========
export function hoursByCategoryForProject(db, projectId, employeeId = null) {
  let sql = `
    SELECT COALESCE(wc.name,'Без категории') as cat, wc.color,
           COALESCE(SUM((julianday(datetime(te.end_time_utc)) - julianday(datetime(te.start_time_utc))) * 24), 0) as hours
    FROM time_entries te
    LEFT JOIN work_categories wc ON wc.id = te.work_category_id
    WHERE te.project_id = ? AND te.end_time_utc IS NOT NULL
  `;
  const params = [projectId];
  if (employeeId !== null) {
    sql += ' AND te.employee_id = ?';
    params.push(employeeId);
  }
  sql += ' GROUP BY te.work_category_id';
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

// ========== ПОДСЧЁТ ФОРМАТОВ ПО ПРОЕКТУ ==========
export function formatsSumForProject(db, projectId, employeeId = null) {
    let whereClause = 'project_id = ?';
    const params = [projectId];
    if (employeeId !== null) {
        whereClause += ' AND employee_id = ?';
        params.push(employeeId);
    }
    const out = { a1: 0, check: 0, change: 0 };
    const tables = [
        ['a1', 'a1_formats'],
        ['check', 'check_formats'],
        ['change', 'change_formats']
    ];
    
    for (const [key, table] of tables) {
        const sql = `SELECT COALESCE(SUM(quantity),0) as total FROM ${table} WHERE ${whereClause}`;
        const stmt = db.prepare(sql);
        stmt.bind(params);
        if (stmt.step()) {
            const row = stmt.getAsObject();
            out[key] = Number(row.total || 0);
        }
        stmt.free();
    }
    
    return out;
}

// ========== ПРОВЕРКА, ЯВЛЯЕТСЯ ЛИ ПРОЕКТ ПОЛНОСТЬЮ АРХИВНЫМ ==========
export function isProjectFullyArchived(db, projectId) {
  const stmt = db.prepare(`
    SELECT COUNT(*) as total,
           SUM(CASE WHEN employee_status = 'completed' THEN 1 ELSE 0 END) as completed
    FROM project_members
    WHERE project_id = ?
  `);
  stmt.bind([projectId]);
  let result = { total: 0, completed: 0 };
  if (stmt.step()) {
    const row = stmt.getAsObject();
    result.total = row.total || 0;
    result.completed = row.completed || 0;
  }
  stmt.free();
  return result.total > 0 && result.total === result.completed;
}