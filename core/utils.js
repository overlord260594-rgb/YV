// src/core/utils.js
// Общие утилиты

export function padZero(n) {
  return String(n).padStart(2, '0');
}

export function dateStr(y, m, d) {
  return y + '-' + padZero(m) + '-' + padZero(d);
}

export function getMonthName(month) {
  const names = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
    'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  return names[month - 1];
}

export function daysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

export function formatRuDate(s) {
  if (!s) return '';
  const m = String(s).match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? (m[3] + '.' + m[2] + '.' + m[1]) : String(s);
}

export function projRows(db, sql, params) {
  try {
    const stmt = db.prepare(sql);
    stmt.bind(params || []);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
  } catch (e) {
    console.error('[Utils] Ошибка запроса:', e.message);
    return [];
  }
}

export function safeNumber(val) {
  const num = Number(val);
  return isNaN(num) ? 0 : num;
}