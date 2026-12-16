// ============================================================
// migrations.js — Миграции схемы БД «Учёт времени»
//
// Выполняется при каждом запуске после загрузки БД.
// Идемпотентно: если колонка уже есть — ничего не делает.
//
// Текущие миграции:
// - Добавление колонок tags / is_pinned / pin_order / is_break
//   в таблицу projects (для совместимости с TimeTracker)
// ============================================================

const fs = require('fs');
const path = require('path');

/**
 * Проверить, есть ли колонка в таблице.
 * @param {Object} db — sql.js Database
 * @param {string} table — имя таблицы
 * @param {string} column — имя колонки
 * @returns {boolean}
 */
function hasColumn(db, table, column) {
  try {
    const info = db.exec(`PRAGMA table_info(${table})`);
    if (info.length === 0) return false;
    const cols = info[0].values.map(row => row[1]);
    return cols.includes(column);
  } catch (e) {
    return false;
  }
}

/**
 * Добавить колонку, если её нет.
 * @param {Object} db — sql.js Database
 * @param {string} table — имя таблицы
 * @param {string} column — имя колонки
 * @param {string} typeDef — SQL тип (например, "INTEGER DEFAULT 0")
 * @returns {boolean} — true если колонка была добавлена
 */
function addColumnIfMissing(db, table, column, typeDef) {
  if (hasColumn(db, table, column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${typeDef}`);
  console.log(`[Migrations] Добавлена колонка ${table}.${column}`);
  return true;
}

/**
 * Основная функция миграций.
 * @param {string} dbPath — путь к файлу БД
 * @returns {Promise<void>}
 */
async function runMigrations(dbPath) {
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const buffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(new Uint8Array(buffer));

  let changed = false;

  try {
    // === Миграция: колонки для совместимости с TimeTracker ===
    if (addColumnIfMissing(db, 'projects', 'tags', 'TEXT')) changed = true;
    if (addColumnIfMissing(db, 'projects', 'is_pinned', 'INTEGER DEFAULT 0')) changed = true;
    if (addColumnIfMissing(db, 'projects', 'pin_order', 'INTEGER DEFAULT 0')) changed = true;
    if (addColumnIfMissing(db, 'projects', 'is_break', 'INTEGER DEFAULT 0')) changed = true;

    // Синхронизация is_break: «Перерыв» (id=5) должен иметь is_break=1
    if (changed) {
      db.run(`UPDATE projects SET is_break = 1 WHERE id = 5`);
      db.run(`UPDATE projects SET is_break = 0 WHERE id != 5`);
      console.log('[Migrations] Синхронизировано поле is_break для системных проектов');
    }

    // === Индексы для быстрой сортировки ===
    try {
      db.exec(`CREATE INDEX IF NOT EXISTS idx_projects_pinned
               ON projects(is_pinned, pin_order)`);
    } catch (e) {
      console.warn('[Migrations] Не удалось создать индекс idx_projects_pinned:', e.message);
    }

    // === Сохранение ===
    if (changed) {
      const data = db.export();
      const tmpPath = dbPath + '.tmp';
      fs.writeFileSync(tmpPath, Buffer.from(data));
      fs.renameSync(tmpPath, dbPath);
      console.log('[Migrations] Изменения сохранены в БД');
    } else {
      console.log('[Migrations] Изменений не требуется');
    }
  } catch (err) {
    console.error('[Migrations] Ошибка:', err);
  } finally {
    db.close();
  }
}

module.exports = { runMigrations };