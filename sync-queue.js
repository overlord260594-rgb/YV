// ============================================================
// sync-queue.js — Общий модуль очереди синхронизации
// ============================================================

const fs = require('fs');
const path = require('path');

// ============================================================
// Состояние модуля
// ============================================================
const state = {
  dbPath: '',
  syncQueueDir: '',
  syncProcessedDir: '',
  syncFailedDir: '',
  lockDir: '',
  lockPath: '',
  logPath: '',
  localQueueDir: '',

  sql: null,
  db: null,
  dbBaseline: null,
  lastRefreshTime: null,

  isLeader: false,
  leaderLockAgeMs: 60000,
  listeners: []
};

// Whitelist таблиц и типов операций
const ALLOWED_TABLES = new Set([
  'time_entries', 'projects', 'project_members', 'work_categories',
  'work_schedule', 'absences',
  'a1_formats', 'check_formats', 'change_formats',
  'employees', 'settings'
]);

const ALLOWED_TYPES = new Set(['insert', 'update', 'delete']);

// ============================================================
// Логирование
// ============================================================
function log(message) {
  const line = `[${new Date().toISOString()}] ${message}\r\n`;
  try {
    if (state.logPath) fs.appendFileSync(state.logPath, line);
  } catch (e) {}
  console.log('[SyncQueue]', message);
}

// ============================================================
// Инициализация
// ============================================================
async function init(dbPath, initSqlJsFn, localQueueDir = '') {
  if (!dbPath) throw new Error('[SyncQueue] dbPath не задан');
  if (typeof initSqlJsFn !== 'function') {
    throw new Error('[SyncQueue] initSqlJsFn не задан');
  }

  state.dbPath = dbPath;
  state.logPath = path.join(path.dirname(dbPath), 'sync_debug.log');

  const dbDir = path.dirname(dbPath);
  state.syncQueueDir     = path.join(dbDir, 'sync_queue');
  state.syncProcessedDir = path.join(dbDir, 'sync_processed');
  state.syncFailedDir    = path.join(dbDir, 'sync_failed');
  state.lockDir          = path.join(dbDir, 'lock');
  state.lockPath         = path.join(state.lockDir, 'apply.lock');
  state.localQueueDir    = localQueueDir || path.join(dbDir, 'offline_queue');

  // Создаём папки
  for (const dir of [state.syncQueueDir, state.syncProcessedDir, state.syncFailedDir, state.lockDir, state.localQueueDir]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  // Загружаем sql.js один раз
  state.sql = await initSqlJsFn();

  // Загружаем БД
  await loadDb();

  // Убираем брошенный lock с прошлого запуска
  cleanupStaleLock();

  log(`Инициализация завершена. Queue=${state.syncQueueDir}`);
}

// ============================================================
// Загрузка и перечитывание БД
// ============================================================
async function loadDb() {
  if (!state.sql) {
    throw new Error('[SyncQueue] sql.js не загружен. Сначала вызовите init()');
  }
  if (!fs.existsSync(state.dbPath)) {
    throw new Error(`[SyncQueue] Файл БД не найден: ${state.dbPath}`);
  }

  const buffer = fs.readFileSync(state.dbPath);

  if (state.db) {
    try { state.db.close(); } catch (e) {}
    state.db = null;
  }

  state.db = new state.sql.Database(new Uint8Array(buffer));

  const st = fs.statSync(state.dbPath);
  state.dbBaseline = { mtimeMs: st.mtimeMs, size: st.size };
  state.lastRefreshTime = new Date();
  log(`БД загружена (${buffer.length} байт)`);
}

function readFreshIfChanged() {
  if (!state.dbBaseline || !state.sql || !state.db) return false;
  try {
    const st = fs.statSync(state.dbPath);
    if (st.mtimeMs !== state.dbBaseline.mtimeMs || st.size !== state.dbBaseline.size) {
      log(`БД изменилась извне (mtime=${st.mtimeMs}), перечитываю`);
      const buffer = fs.readFileSync(state.dbPath);
      try { state.db.close(); } catch (e) {}
      state.db = new state.sql.Database(new Uint8Array(buffer));
      state.dbBaseline = { mtimeMs: st.mtimeMs, size: st.size };
      state.lastRefreshTime = new Date();
      emit('refreshed', { mtime: st.mtimeMs });
      return true;
    }
  } catch (e) {
    log(`Ошибка readFreshIfChanged: ${e.message}`);
  }
  return false;
}

function reloadDbFromDisk() {
  if (!state.sql || !state.dbPath) return false;
  try {
    if (!fs.existsSync(state.dbPath)) return false;
    const buffer = fs.readFileSync(state.dbPath);
    try { state.db.close(); } catch (e) {}
    state.db = new state.sql.Database(new Uint8Array(buffer));
    const st = fs.statSync(state.dbPath);
    state.dbBaseline = { mtimeMs: st.mtimeMs, size: st.size };
    state.lastRefreshTime = new Date();
    return true;
  } catch (e) {
    log(`Ошибка reloadDbFromDisk: ${e.message}`);
    return false;
  }
}

// ============================================================
// Безопасное переименование (защита от EBUSY)
// ============================================================
function safeRenameSync(src, dest, retries = 5, delay = 100) {
  for (let i = 0; i < retries; i++) {
    try {
      fs.renameSync(src, dest);
      return true;
    } catch (e) {
      if ((e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES') && i < retries - 1) {
        const sleepMs = delay * Math.pow(1.5, i);
        const waitTill = Date.now() + sleepMs;
        while (Date.now() < waitTill) {}
        continue;
      }
      throw e;
    }
  }
  return false;
}

// ============================================================
// Сброс локального буфера в сетевую папку
// ============================================================
function flushLocalQueue() {
  if (!state.localQueueDir || !fs.existsSync(state.localQueueDir)) return 0;
  if (!state.syncQueueDir || !fs.existsSync(state.syncQueueDir)) return 0;

  let count = 0;
  try {
    const localFiles = fs.readdirSync(state.localQueueDir).filter(f => f.startsWith('sync_') && f.endsWith('.json'));
    for (const f of localFiles) {
      const src = path.join(state.localQueueDir, f);
      const dest = path.join(state.syncQueueDir, f);
      try {
        fs.copyFileSync(src, dest);
        fs.unlinkSync(src);
        count++;
      } catch (e) {
        log(`Не удалось перенести оффлайн-файл ${f}: ${e.message}`);
      }
    }
  } catch (e) {
    log(`Ошибка flushLocalQueue: ${e.message}`);
  }
  return count;
}

// ============================================================
// Lock лидера
// ============================================================
function tryBecomeLeader() {
  try {
    fs.writeFileSync(
      state.lockPath,
      JSON.stringify({
        pid: process.pid,
        time: new Date().toISOString()
      }),
      { flag: 'wx' }
    );
    state.isLeader = true;
    return true;
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    log(`Ошибка создания lock: ${e.message}`);
    return false;
  }
}

function releaseLeaderLock() {
  if (!state.isLeader) return;
  try {
    if (fs.existsSync(state.lockPath)) fs.unlinkSync(state.lockPath);
  } catch (e) {
    log(`Ошибка удаления lock: ${e.message}`);
  }
  state.isLeader = false;
}

function cleanupStaleLock() {
  try {
    if (!fs.existsSync(state.lockPath)) return;
    const st = fs.statSync(state.lockPath);
    const age = Date.now() - st.mtimeMs;
    if (age > state.leaderLockAgeMs) {
      log(`Найден брошенный lock (age=${Math.round(age / 1000)} сек), удаляю`);
      fs.unlinkSync(state.lockPath);
    }
  } catch (e) {
    log(`Ошибка cleanupStaleLock: ${e.message}`);
  }
}

// ============================================================
// Очередь операций
// ============================================================
function enqueueOperation(employeeId, employeeName, operations, client) {
  if (!operations || operations.length === 0) return null;

  const timestamp = Date.now();
  const random = Math.random().toString(36).substr(2, 6);
  const fileName = `sync_${employeeId}_${timestamp}_${random}.json`;
  const filePath = path.join(state.syncQueueDir, fileName);
  const tmpPath = filePath + '.tmp';

  const payload = {
    version: 1,
    employee_id: employeeId,
    employee_name: employeeName || '',
    client: client || 'unknown',
    timestamp: new Date().toISOString(),
    operations: operations
  };

  try {
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    safeRenameSync(tmpPath, filePath);
    log(`Очередь: ${fileName} (${operations.length} операций, client=${payload.client})`);
    return fileName;
  } catch (e) {
    log(`Сетевая ошибка при записи ${fileName}, сохраняем локально: ${e.message}`);
    try {
      const localPath = path.join(state.localQueueDir, fileName);
      fs.writeFileSync(localPath, JSON.stringify(payload, null, 2), 'utf8');
      return fileName;
    } catch (localErr) {
      log(`Критическая ошибка: не удалось сохранить даже локально: ${localErr.message}`);
      return null;
    }
  }
}

// ============================================================
// Применение очереди
// ============================================================
function applyPendingOperations() {
  if (!state.isLeader) {
    log('applyPendingOperations вызван не лидером — пропуск');
    return { applied: 0, files: 0, errors: 0 };
  }

  let files = [];
  try {
    files = fs.readdirSync(state.syncQueueDir)
      .filter(f => f.startsWith('sync_') && f.endsWith('.json'))
      .sort();
  } catch (e) {
    log(`Ошибка чтения очереди: ${e.message}`);
    return { applied: 0, files: 0, errors: 0 };
  }

  if (files.length === 0) return { applied: 0, files: 0, errors: 0 };

  log(`applyPendingOperations: ${files.length} файлов`);
  reloadDbFromDisk();

  let appliedCount = 0;
  let errorsCount = 0;
  const processedFiles = [];
  const failedFiles = [];

  for (const file of files) {
    const filePath = path.join(state.syncQueueDir, file);
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const payload = JSON.parse(raw);
      if (!payload.operations || !Array.isArray(payload.operations)) {
        throw new Error('В файле нет массива operations');
      }

      let fileApplied = 0;
      for (const op of payload.operations) {
        applyOperation(state.db, op);
        fileApplied++;
      }

      appliedCount += fileApplied;
      processedFiles.push(file);
      log(`Применён ${file}: ${fileApplied} операций`);
    } catch (e) {
      log(`Ошибка ${file}: ${e.message}`);
      errorsCount++;
      failedFiles.push(file);
    }
  }

  if (processedFiles.length > 0) {
    try {
      const buffer = Buffer.from(state.db.export());
      const tmpPath = state.dbPath + '.tmp';
      fs.writeFileSync(tmpPath, buffer);
      safeRenameSync(tmpPath, state.dbPath);

      const st = fs.statSync(state.dbPath);
      state.dbBaseline = { mtimeMs: st.mtimeMs, size: st.size };
      state.lastRefreshTime = new Date();

      log(`БД сохранена (${buffer.length} байт)`);
      emit('refreshed', { applied: appliedCount });
    } catch (e) {
      log(`Ошибка сохранения БД: ${e.message}`);
      errorsCount++;
    }
  }

  for (const file of processedFiles) {
    try {
      fs.renameSync(path.join(state.syncQueueDir, file), path.join(state.syncProcessedDir, file));
    } catch (e) {
      try { fs.unlinkSync(path.join(state.syncQueueDir, file)); } catch (_) {}
    }
  }

  for (const file of failedFiles) {
    try {
      fs.renameSync(path.join(state.syncQueueDir, file), path.join(state.syncFailedDir, file));
    } catch (e) {
      log(`Не удалось переместить failed ${file}: ${e.message}`);
    }
  }

  cleanupArchive(7);
  return { applied: appliedCount, files: processedFiles.length, errors: errorsCount };
}

function getRow(db, sql, params) {
  try {
    const stmt = db.prepare(sql);
    stmt.bind(params);
    let row = null;
    if (stmt.step()) row = stmt.getAsObject();
    stmt.free();
    return row;
  } catch { return null; }
}

function applyOperation(db, op) {
  if (!op || !op.type || !op.table) throw new Error('Некорректная операция: нет type или table');
  if (!ALLOWED_TYPES.has(op.type)) throw new Error(`Недопустимый тип: ${op.type}`);
  if (!ALLOWED_TABLES.has(op.table)) throw new Error(`Недопустимая таблица: ${op.table}`);

  const naturalKeys = {
    // ⚠️ project_id обязателен: два разных проекта могут иметь одинаковое время,
    // и без project_id в ключе второй INSERT превращался в UPDATE первого.
    time_entries: ['employee_id', 'project_id', 'start_time_utc'],
    // Убрали таблицы форматов, чтобы можно было добавлять несколько чертежей в одном месяце.
    // Дедупликация теперь работает через id записи в main.js.
    projects: ['name', 'code']
  };

  if (op.type === 'insert') {
    if (!op.data || typeof op.data !== 'object') throw new Error('insert: нет data');
    let data = Object.assign({}, op.data);

    if (op.table === 'time_entries' && !data.entry_date && data.start_time_utc) {
      data.entry_date = String(data.start_time_utc).substring(0, 10);
    }

    const keys = naturalKeys[op.table];
    let existingId = null;

    if (keys) {
      let values = keys.map(k => data[k]);
      let sql;

      if (op.table === 'projects') {
        // ⚠️ naturalKeys для projects = ['name','code'] → values = [name, code].
        // Но SQL ожидает сначала code, потом name. Явно меняем порядок.
        values = [data.code, data.name];
        sql = `SELECT id FROM ${op.table} WHERE IFNULL(code,'') = IFNULL(?,'') AND name = ?`;
      } else {
        const conditions = keys.map(k => `${k} = ?`).join(' AND ');
        sql = `SELECT id FROM ${op.table} WHERE ${conditions}`;
      }

      const existing = getRow(db, sql, values);
      if (existing) existingId = existing.id;
    }

    if (existingId) {
      const updateData = Object.assign({}, data);
      delete updateData.id;
      if (keys) keys.forEach(k => delete updateData[k]);
      
      const cols = Object.keys(updateData);
      if (cols.length > 0) {
        const setClause = cols.map(c => `${c} = ?`).join(', ');
        db.run(`UPDATE ${op.table} SET ${setClause} WHERE id = ?`, [...cols.map(c => updateData[c]), existingId]);
      }
      return;
    }

    if (data.id) {
      const idCheck = getRow(db, `SELECT 1 FROM ${op.table} WHERE id = ?`, [data.id]);
      if (idCheck) delete data.id;
    }

    const cols = Object.keys(data);
    const vals = cols.map(c => data[c]);
    const placeholders = cols.map(() => '?').join(', ');
    const keyword = op.or_ignore ? 'INSERT OR IGNORE' : 'INSERT';
    db.run(`${keyword} INTO ${op.table} (${cols.join(', ')}) VALUES (${placeholders})`, vals);

  } else if (op.type === 'update') {
    if (!op.data || typeof op.data !== 'object') throw new Error('update: нет data');
    if (!op.where || typeof op.where !== 'object' || Object.keys(op.where).length === 0) {
      throw new Error('update: нет where');
    }

    // ⚠️ Защита от коллизий ID: для time_entries обязательно фильтруем ещё и по employee_id
    const where = Object.assign({}, op.where);
    if (op.table === 'time_entries' && where.employee_id === undefined) {
      if (op.data.employee_id != null) {
        where.employee_id = op.data.employee_id;
      } else if (where.id != null) {
        const found = getRow(db, 'SELECT employee_id FROM time_entries WHERE id = ?', [where.id]);
        if (found && found.employee_id != null) where.employee_id = found.employee_id;
      }
    }

    const setCols = Object.keys(op.data);
    const setVals = setCols.map(c => op.data[c]);
    const whereCols = Object.keys(where);
    const whereVals = whereCols.map(c => where[c]);
    const setClause = setCols.map(c => `${c} = ?`).join(', ');
    const whereClause = whereCols.map(c => `${c} = ?`).join(' AND ');
    db.run(`UPDATE ${op.table} SET ${setClause} WHERE ${whereClause}`, [...setVals, ...whereVals]);

  } else if (op.type === 'delete') {
    if (!op.where || typeof op.where !== 'object' || Object.keys(op.where).length === 0) {
      throw new Error('delete: нет where');
    }

    // ⚠️ Защита от коллизий ID: для time_entries обязательно фильтруем ещё и по employee_id
    const where = Object.assign({}, op.where);
    if (op.table === 'time_entries' && where.employee_id === undefined && where.id != null) {
      const found = getRow(db, 'SELECT employee_id FROM time_entries WHERE id = ?', [where.id]);
      if (found && found.employee_id != null) where.employee_id = found.employee_id;
    }

    const whereCols = Object.keys(where);
    const whereVals = whereCols.map(c => where[c]);
    const whereClause = whereCols.map(c => `${c} = ?`).join(' AND ');
    db.run(`DELETE FROM ${op.table} WHERE ${whereClause}`, whereVals);
  }
}

function cleanupArchive(daysOld) {
  const maxAgeMs = daysOld * 24 * 60 * 60 * 1000;
  for (const dir of [state.syncProcessedDir, state.syncFailedDir]) {
    try {
      const files = fs.readdirSync(dir);
      const now = Date.now();
      for (const f of files) {
        const p = path.join(dir, f);
        const st = fs.statSync(p);
        if (now - st.mtimeMs > maxAgeMs) fs.unlinkSync(p);
      }
    } catch (e) {}
  }
}

// ============================================================
// Возврат файлов из sync_failed/ в sync_queue/
// Даёт каждому файлу одну дополнительную попытку применить его
// новым устойчивым алгоритмом applyOperation (защита от коллизий ID).
// Чтобы не зацикливаться, при возврате в имя файла добавляется маркер _retried.
// Повторно уже возвращённые файлы (содержащие _retried) не берутся.
// ============================================================
function retryFailedOperations() {
  if (!state.syncFailedDir || !state.syncQueueDir) return 0;
  if (!fs.existsSync(state.syncFailedDir)) return 0;
  if (!fs.existsSync(state.syncQueueDir)) return 0;

  let retried = 0;
  try {
    const files = fs.readdirSync(state.syncFailedDir)
      .filter(f => f.startsWith('sync_') && f.endsWith('.json'));

    for (const file of files) {
      // Уже была одна попытка возврата — не зацикливаемся
      if (file.includes('_retried')) continue;

      const src = path.join(state.syncFailedDir, file);
      const retriedName = file.replace(/\.json$/, '_retried.json');
      const dest = path.join(state.syncQueueDir, retriedName);

      try {
        // Если файл с таким именем уже в очереди — удалим старый, чтобы не дублировать
        if (fs.existsSync(dest)) {
          try { fs.unlinkSync(dest); } catch (_) {}
        }
        fs.copyFileSync(src, dest);
        fs.unlinkSync(src);
        retried++;
      } catch (e) {
        log(`[Retry] Не удалось вернуть ${file}: ${e.message}`);
      }
    }

    if (retried > 0) {
      log(`[Retry] Возвращено ${retried} файлов из sync_failed в sync_queue`);
    }
  } catch (e) {
    log(`[Retry] Ошибка чтения sync_failed: ${e.message}`);
  }

  return retried;
}

function on(event, callback) {
  state.listeners.push({ event, callback });
}

function emit(event, data) {
  state.listeners.forEach(l => {
    if (l.event === event) {
      try { l.callback(data); } catch (e) { log(`Ошибка listener: ${e.message}`); }
    }
  });
}

function getDb() { return state.db; }
function getLastRefreshTime() { return state.lastRefreshTime; }
function getDbPath() { return state.dbPath; }
function isLeader() { return state.isLeader; }
function getStatus() {
  return {
    isLeader: state.isLeader,
    dbPath: state.dbPath,
    queuePath: state.syncQueueDir,
    lastRefreshTime: state.lastRefreshTime ? state.lastRefreshTime.toISOString() : null
  };
}

module.exports = {
  init,
  loadDb,
  readFreshIfChanged,
  reloadDbFromDisk,
  tryBecomeLeader,
  releaseLeaderLock,
  cleanupStaleLock,
  enqueueOperation,
  applyPendingOperations,
  flushLocalQueue,
  retryFailedOperations,
  on,
  getDb,
  getLastRefreshTime,
  getDbPath,
  isLeader,
  getStatus
};