// src/core/db.js
// Работа с базой данных
//
// Рендерер держит в памяти копию БД (ArrayBuffer из main).
// При сохранении — отправляет всю БД через IPC, main делает diff и кладёт в очередь.
// При получении события sync:imported — сбрасываем кэш и перечитываем.
//
// ВАЖНО: не путать с main-процессом, где БД — единый источник правды.
// Рендерерская копия нужна только для локальных SELECT'ов и UI.

let dbInstance = null;
let sqlJsModule = null;

// ============================================================
// Загрузка sql.js (один раз)
// ============================================================
async function ensureSqlJs() {
  if (sqlJsModule) return sqlJsModule;
  sqlJsModule = await window.initSqlJs({
    locateFile: file => `vendor/${file}`
  });
  return sqlJsModule;
}

// ============================================================
// Загрузка/перечитывание БД из main
// ============================================================
export async function getDb() {
  if (dbInstance) return dbInstance;

  try {
    const SQL = await ensureSqlJs();
    const arrayBuffer = await window.api.readDb();
    const db = new SQL.Database(new Uint8Array(arrayBuffer));
    dbInstance = db;
    window.appState.db = db;
    return db;
  } catch (err) {
    console.error('❌ Ошибка загрузки БД:', err);
    dbInstance = null;
    window.appState.db = null;
    throw new Error('Не удалось открыть базу данных: ' + err.message);
  }
}

// ============================================================
// Принудительное перечитывание (после sync:imported)
// ============================================================
export async function refreshFromMain() {
  clearDbCache();
  try {
    return await getDb();
  } catch (e) {
    console.error('❌ Ошибка перечитывания БД:', e);
    return null;
  }
}

// ============================================================
// Сохранение — main сделает diff и положит операции в очередь
// ============================================================
export async function saveDb() {
  if (!dbInstance) {
    console.warn('[db] saveDb вызван без dbInstance — пропуск');
    return { ok: false, error: 'БД не загружена' };
  }

  try {
    const arrayBuffer = dbInstance.export();
    const result = await window.api.saveDb(arrayBuffer);

    if (result && result.queued) {
      console.log(`[db] Сохранено в очередь: ${result.diffCount} операций (${result.file || '?'})`);
    } else if (result && result.diffCount === 0) {
      // Изменений не было — нормально
    }

    // 🔑 КЛЮЧЕВОЕ ИСПРАВЛЕНИЕ: сбрасываем локальный кеш,
    // чтобы при следующем вызове getDb() подтянуть свежие данные из main
    if (result && result.ok) {
      clearDbCache();
    }

    return result || { ok: true };
  } catch (e) {
    console.error('[db] Ошибка saveDb:', e);
    return { ok: false, error: e.message };
  }
}

// ============================================================
// Геттеры / сеттеры / очистка
// ============================================================
export function getDbInstance() {
  return dbInstance;
}

export function setDbInstance(db) {
  dbInstance = db;
  window.appState.db = db;
}

export function clearDbCache() {
  dbInstance = null;
  window.appState.db = null;
}