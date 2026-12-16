// main.js – с параметризованными запросами и улучшенной синхронизацией

// ============================================================
// ЗАЩИТА ОТ EPIPE
// Когда родительский процесс (cmd/npm) завершается, его pipe для stdout/stderr
// закрывается. Любой console.log после этого вызывает ошибку "EPIPE: broken pipe"
// и роняет приложение. Оборачиваем консольные методы в try/catch.
// ============================================================
(function patchConsoleForEPIPE() {
  const methods = ['log', 'error', 'warn', 'info', 'debug'];
  methods.forEach((m) => {
    const original = console[m];
    console[m] = function (...args) {
      try {
        original.apply(console, args);
      } catch (e) {
        // Игнорируем ошибки записи в консоль (EPIPE и другие)
      }
    };
  });

  try {
    if (process.stdout && process.stdout.on) {
      process.stdout.on('error', (err) => {
        if (err && err.code === 'EPIPE') return;
      });
    }
    if (process.stderr && process.stderr.on) {
      process.stderr.on('error', (err) => {
        if (err && err.code === 'EPIPE') return;
      });
    }
  } catch (e) {}
})();

const { app, BrowserWindow, ipcMain, dialog, Menu, Tray, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const Store = require('electron-store');
const { exec } = require('child_process');
const initSqlJs = require('sql.js');
const migrations = require('./migrations');
const syncQueue = require('./sync-queue');
const backupManager = require('./backup-manager');

const store = new Store({
  defaults: {
    dbPath: '',
    currentEmployeeId: null,
    timeTrackerPath: '',
    pinnedProjects: []
  }
});

// Поддержка аргументов командной строки --db-path=... и --user-id=...
for (const arg of process.argv.slice(1)) {
  if (arg.startsWith('--db-path=')) {
    const val = arg.slice('--db-path='.length).replace(/^["']|["']$/g, '');
    if (val) store.set('dbPath', val);
  } else if (arg.startsWith('--user-id=')) {
    const val = parseInt(arg.slice('--user-id='.length));
    if (!isNaN(val)) store.set('currentEmployeeId', val);
  }
}

let mainWindow = null;
let tray = null;
let isQuitting = false;
let dbInstance = null;
let dbBaseline = null;
let syncLoopTimer = null;

// Флаг: при следующем открытии окна — открыть диалог добавления проекта
let pendingOpenAddProject = false;

// Флаг: окно было скрыто до открытия диалога (чтобы вернуть его в трей)
let wasHiddenBeforeDialog = false;

// Флаг: первый запуск приложения завершён (для отправки IPC после готовности рендерера)
let appReady = false;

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

function atomicWriteFileSync(targetPath, buffer) {
  const tmpPath = targetPath + '.tmp';
  fs.writeFileSync(tmpPath, buffer);
  safeRenameSync(tmpPath, targetPath);
}

// ============================================================
// Импорт sync-файлов с параметризованными запросами и логами
// ============================================================
async function importTimeTrackerSync() {
  console.log('[Sync] === importTimeTrackerSync START ===');
  const dbPath = store.get('dbPath');
  console.log('[Sync] dbPath из store:', dbPath);

  if (!dbPath) {
    console.log('[Sync] dbPath не задан, выход');
    return;
  }

  const dbDir = path.dirname(dbPath);
  const logPath = path.join(dbDir, 'sync_debug.log');

  function log(message) {
    const line = `[${new Date().toLocaleString()}] ${message}\r\n`;
    try { fs.appendFileSync(logPath, line); } catch (e) {}
    console.log('[Sync]', message);
  }

  log('=== importTimeTrackerSync START ===');

  try {
    const syncFolder = path.join(dbDir, 'timetracker_sync');
    console.log('[Sync] syncFolder:', syncFolder);

    if (!fs.existsSync(syncFolder)) {
      log('Папка timetracker_sync не найдена');
      console.log('[Sync] Папка не существует');
      return;
    }

    const files = fs.readdirSync(syncFolder).filter(f => f.startsWith('sync_') && f.endsWith('.json'));
    log('Найдено файлов: ' + files.length);
    console.log('[Sync] Найдено файлов:', files.length, files);

    if (files.length === 0) {
      log('Нет файлов для импорта');
      console.log('[Sync] Нет файлов для импорта');
      return;
    }

    let SQL;
    try {
      SQL = await initSqlJs();
    } catch (e) {
      SQL = await initSqlJs({ locateFile: file => path.join(__dirname, 'node_modules', 'sql.js', 'dist', file) });
    }

    if (!fs.existsSync(dbPath)) {
      log('Файл database.db не найден');
      console.log('[Sync] Файл БД не найден');
      return;
    }

    const buffer = fs.readFileSync(dbPath);
    const db = new SQL.Database(new Uint8Array(buffer));

    // Создаём таблицу project_members, если её нет
    db.exec(`CREATE TABLE IF NOT EXISTS project_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      employee_id INTEGER NOT NULL,
      employee_status TEXT DEFAULT 'active',
      joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      completed_at DATETIME,
      UNIQUE(project_id, employee_id)
    )`);

    let importedCount = 0, updatedCount = 0, memberCount = 0;
    const processedFiles = [];

    for (const file of files) {
      const filePath = path.join(syncFolder, file);
      try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const data = JSON.parse(raw);
        log('Обработка: ' + file + ', employee_id=' + data.employee_id);
        console.log('[Sync] Обработка файла:', file, data);

        if (!data.employee_id) continue;

        // Импорт записей времени
        if (data.entries && data.entries.length) {
          for (const entry of data.entries) {
            if (!entry.project_id || !entry.start_time_utc || !entry.end_time_utc) continue;
            const entryDate = entry.entry_date || String(entry.start_time_utc).substring(0, 10);

            // Проверка существования
            let existingId = null;
            const checkStmt = db.prepare(`SELECT id FROM time_entries WHERE employee_id = ? AND project_id = ? AND start_time_utc = ?`);
            checkStmt.bind([data.employee_id, entry.project_id, entry.start_time_utc]);
            if (checkStmt.step()) existingId = checkStmt.getAsObject().id;
            checkStmt.free();

            if (!existingId) {
              const insertStmt = db.prepare(`INSERT INTO time_entries (employee_id, project_id, work_category_id, start_time_utc, end_time_utc, entry_date, note, synced) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`);
              insertStmt.run([data.employee_id, entry.project_id, entry.work_category_id || null, entry.start_time_utc, entry.end_time_utc, entryDate, entry.note || '']);
              insertStmt.free();
              importedCount++;
            } else {
              const updateStmt = db.prepare(`UPDATE time_entries SET end_time_utc = ?, work_category_id = ?, entry_date = ?, note = ?, synced = 1 WHERE id = ?`);
              updateStmt.run([entry.end_time_utc, entry.work_category_id || null, entryDate, entry.note || '', existingId]);
              updateStmt.free();
              updatedCount++;
            }

            // Добавление в project_members
            const memStmt = db.prepare(`SELECT id FROM project_members WHERE project_id = ? AND employee_id = ?`);
            memStmt.bind([entry.project_id, data.employee_id]);
            const exists = memStmt.step();
            memStmt.free();
            if (!exists) {
              const insertMem = db.prepare(`INSERT OR IGNORE INTO project_members (project_id, employee_id) VALUES (?, ?)`);
              insertMem.run([entry.project_id, data.employee_id]);
              insertMem.free();
              memberCount++;
            }
          }
        }

        // Импорт новых проектов
        if (data.new_projects && data.new_projects.length) {
          for (const proj of data.new_projects) {
            if (!proj.name) continue;
            let projectId = null;
            // Поиск по коду и имени
            const findStmt = db.prepare(`SELECT id FROM projects WHERE IFNULL(code,'') = ? AND name = ?`);
            findStmt.bind([proj.code || null, proj.name]);
            if (findStmt.step()) projectId = findStmt.getAsObject().id;
            findStmt.free();

            if (!projectId) {
              const insertProj = db.prepare(`INSERT INTO projects (code, name, tags, created_by) VALUES (?, ?, ?, ?)`);
              insertProj.run([proj.code || null, proj.name, proj.tags || '[]', proj.created_by || data.employee_id || null]);
              insertProj.free();
              const lastIdResult = db.exec("SELECT last_insert_rowid()");
              if (lastIdResult.length && lastIdResult[0].values.length) projectId = lastIdResult[0].values[0][0];
            }

            if (projectId && data.employee_id) {
              const insertMem = db.prepare(`INSERT OR IGNORE INTO project_members (project_id, employee_id) VALUES (?, ?)`);
              insertMem.run([projectId, data.employee_id]);
              insertMem.free();
              memberCount++;
            }
          }
        }

        processedFiles.push(filePath);
      } catch (fileError) {
        log('Ошибка обработки файла ' + file + ': ' + fileError.message);
        console.error('[Sync] Ошибка файла:', fileError);
      }
    }

    if (importedCount > 0 || updatedCount > 0 || memberCount > 0) {
      const exported = db.export();
      fs.writeFileSync(dbPath, Buffer.from(exported));
      log('Сохранено: imported=' + importedCount + ', updated=' + updatedCount + ', members=' + memberCount);
      console.log('[Sync] Сохранено: imported=' + importedCount + ', updated=' + updatedCount + ', members=' + memberCount);

      // ===== КЛЮЧЕВОЕ ИСПРАВЛЕНИЕ: СБРАСЫВАЕМ КЭШ БД =====
      dbInstance = null;
      console.log('[Sync] dbInstance сброшен, при следующем чтении БД будет перезагружена');
    }
    db.close();

    // Удаляем обработанные файлы
    for (const filePath of processedFiles) {
      try { fs.unlinkSync(filePath); log('Удалён: ' + path.basename(filePath)); } catch (e) {}
    }

    if (mainWindow && mainWindow.webContents) {
      mainWindow.webContents.send('sync:imported', { importedCount, updatedCount, memberCount });
    }
    log('=== importTimeTrackerSync FINISH ===');
    console.log('[Sync] === importTimeTrackerSync FINISH ===');
  } catch (fatalError) {
    console.error('[Sync] FATAL:', fatalError);
  }
}
// ============================================================
// Sync-loop: каждые 5 секунд
//   1. Чистим брошенный lock
//   2. Пытаемся стать лидером
//   3. Если лидер — применяем очередь, отпускаем lock
//   4. Перечитываем БД, если mtime изменился
// ============================================================
async function runSyncTick() {
  try {
    // 1. Пытаемся отправить накопленные оффлайн-операции на сетевой диск
    syncQueue.flushLocalQueue();
    
    // 2. Чистим брошенный lock
    syncQueue.cleanupStaleLock();

    // 3. Всегда проверяем внешние изменения БД на диске
    const refreshed = syncQueue.readFreshIfChanged();
    if (refreshed) {
      console.log('[SyncLoop] БД обновлена извне');
      dbInstance = null;
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('sync:imported', { importedCount: 0 });
      }
    }

    // 4. Если есть операции в очереди — применяем
    const becameLeader = syncQueue.tryBecomeLeader();
    if (becameLeader) {
      const result = syncQueue.applyPendingOperations();
      syncQueue.releaseLeaderLock();

      if (result.applied > 0) {
        console.log(`[SyncLoop] Применено ${result.applied} операций из ${result.files} файлов`);
        dbInstance = null;
        if (mainWindow && mainWindow.webContents) {
          mainWindow.webContents.send('sync:imported', {
            importedCount: result.applied,
            updatedCount: 0,
            memberCount: 0
          });
        }
      }
    }

    // Если дошли сюда без ошибок — сеть работает
    if (mainWindow && mainWindow.webContents) {
      mainWindow.webContents.send('network:status', 'online');
    }
    
  } catch (e) {
    console.error('[SyncLoop] Ошибка такта:', e.message);
    
    // Если произошла ошибка (нет сети, диск недоступен) — отправляем статус оффлайн
    if (mainWindow && mainWindow.webContents) {
      mainWindow.webContents.send('network:status', 'offline');
    }
  }
}

function startSyncLoop() {
  if (syncLoopTimer) clearInterval(syncLoopTimer);
  syncLoopTimer = setInterval(runSyncTick, 60000); // 60 секунд (1 минута)
  console.log('[SyncLoop] Запущен (фоновый интервал 60 сек)');
}

function stopSyncLoop() {
  if (syncLoopTimer) {
    clearInterval(syncLoopTimer);
    syncLoopTimer = null;
    console.log('[SyncLoop] Остановлен (программа в трее)');
  }
}
// ============================================================
// Diff двух БД: возвращает массив операций insert/update/delete
// ============================================================
const SYNC_TABLES = [
  'projects', 'project_members', 'time_entries', 'work_categories',
  'work_schedule', 'absences',
  'a1_formats', 'check_formats', 'change_formats',
  'employees', 'settings'
];

function fetchAllRows(db, table) {
  try {
    const stmt = db.prepare(`SELECT * FROM ${table}`);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  } catch (e) {
    return [];
  }
}

function rowsEqual(a, b) {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function diffRow(oldRow, newRow) {
  const out = {};
  for (const k of Object.keys(newRow)) {
    if (oldRow[k] !== newRow[k]) out[k] = newRow[k];
  }
  return out;
}

function getPkColumn(table) {
  // В нашей схеме PK везде "id", кроме work_schedule (date) и settings (key)
  if (table === 'work_schedule') return 'date';
  if (table === 'settings') return 'key';
  return 'id';
}

function computeDiff(currentDb, incomingDb) {
  const ops = [];
  for (const table of SYNC_TABLES) {
    const pk = getPkColumn(table);
    const oldRows = fetchAllRows(currentDb, table);
    const newRows = fetchAllRows(incomingDb, table);

    const oldMap = new Map(oldRows.map(r => [r[pk], r]));
    const newMap = new Map(newRows.map(r => [r[pk], r]));

    // СНАЧАЛА DELETE (чтобы не затереть новые данные)
    for (const [id, oldRow] of oldMap) {
      if (!newMap.has(id)) {
        const where = { [pk]: id };
        // ⚠️ Защита от коллизий ID: для time_entries фильтруем ещё и по employee_id
        if (table === 'time_entries' && oldRow.employee_id != null) {
          where.employee_id = oldRow.employee_id;
        }
        ops.push({ type: 'delete', table, where });
      }
    }

    // ЗАТЕМ INSERT и UPDATE
    for (const [id, row] of newMap) {
      if (!oldMap.has(id)) {
        ops.push({ type: 'insert', table, data: row });
      } else {
        const oldRow = oldMap.get(id);
        if (!rowsEqual(oldRow, row)) {
          const changed = diffRow(oldRow, row);
          if (Object.keys(changed).length > 0) {
            const where = { [pk]: id };
            // ⚠️ Защита от коллизий ID: для time_entries фильтруем ещё и по employee_id
            if (table === 'time_entries' && row.employee_id != null) {
              where.employee_id = row.employee_id;
            }
            ops.push({
              type: 'update',
              table,
              where,
              data: changed
            });
          }
        }
      }
    }
  }
  return ops;
}

// ============================================================
// Применить операцию к in-memory БД (локально)
// ============================================================
function applyOperationToDb(db, op) {
  if (op.type === 'insert') {
    const cols = Object.keys(op.data);
    const vals = cols.map(c => op.data[c]);
    const placeholders = cols.map(() => '?').join(', ');
    const keyword = op.or_ignore ? 'INSERT OR IGNORE' : 'INSERT';
    db.run(`${keyword} INTO ${op.table} (${cols.join(', ')}) VALUES (${placeholders})`, vals);
  } else if (op.type === 'update') {
    const setCols = Object.keys(op.data);
    const setVals = setCols.map(c => op.data[c]);
    const whereCols = Object.keys(op.where);
    const whereVals = whereCols.map(c => op.where[c]);
    const setClause = setCols.map(c => `${c} = ?`).join(', ');
    const whereClause = whereCols.map(c => `${c} = ?`).join(' AND ');
    db.run(`UPDATE ${op.table} SET ${setClause} WHERE ${whereClause}`,
           [...setVals, ...whereVals]);
  } else if (op.type === 'delete') {
    const whereCols = Object.keys(op.where);
    const whereVals = whereCols.map(c => op.where[c]);
    const whereClause = whereCols.map(c => `${c} = ?`).join(' AND ');
    db.run(`DELETE FROM ${op.table} WHERE ${whereClause}`, whereVals);
  }
}
// ============================================================
// Инициализация sync-queue после миграций
// ============================================================
async function initSyncQueue() {
  const dbPath = store.get('dbPath');
  if (!dbPath) {
    console.warn('[SyncQueue] dbPath не задан, sync-queue не инициализирован');
    return false;
  }

  try {
    const localQueueDir = path.join(app.getPath('userData'), 'offline_queue');
    await syncQueue.init(dbPath, initSqlJs, localQueueDir);

    // Синхронизируем наш dbInstance с sync-queue-копией
    dbInstance = syncQueue.getDb();
    const st = fs.statSync(dbPath);
    dbBaseline = { mtimeMs: st.mtimeMs, size: st.size };

    // Подписываемся на событие refresh от sync-queue
    syncQueue.on('refreshed', (data) => {
      dbInstance = syncQueue.getDb();
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('sync:imported', { importedCount: data.applied || 0 });
      }
    });

    // 🔁 Возврат ранее сбойных файлов из sync_failed/ в sync_queue/
    //    Выполняется ОДИН РАЗ при старте, чтобы не зацикливаться.
    try {
      const retriedCount = syncQueue.retryFailedOperations();
      if (retriedCount > 0) {
        console.log(`[SyncQueue] Возвращено ${retriedCount} файлов из sync_failed в sync_queue`);
      }
    } catch (e) {
      console.error('[SyncQueue] Ошибка retryFailedOperations:', e.message);
    }

    startSyncLoop();
    console.log('[SyncQueue] Инициализация завершена, sync-loop запущен');

    // Инициализируем автоматический ежедневный бэкап
    try {
      backupManager.init(dbPath, () => syncQueue.getDb());
    } catch (e) {
      console.error('[BackupManager] Ошибка инициализации:', e.message);
    }

    return true;
  } catch (e) {
    console.error('[SyncQueue] Ошибка инициализации:', e.message);
    return false;
  }
}
// ========== Создание БД (без изменений) ==========
async function ensureDbExists(dbPath) {
  if (fs.existsSync(dbPath)) return true;
  try {
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    const schema = `
CREATE TABLE employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  position TEXT,
  role TEXT DEFAULT 'user',
  active INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT,
  name TEXT NOT NULL,
  activity_type TEXT NOT NULL DEFAULT 'development',
  parent_project_id INTEGER,
  change_card_number TEXT,
  change_card_date TEXT,
  aggregate TEXT,
  request_number TEXT,
  production TEXT,
  workshop TEXT,
  workshop_rep TEXT,
  required_works TEXT,
  due_date TEXT,
  status TEXT DEFAULT 'В работе',
  is_internal INTEGER DEFAULT 0,
  is_archived INTEGER DEFAULT 0,
  archived_at DATETIME,
  created_by INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  tags TEXT,
  is_pinned INTEGER DEFAULT 0,
  pin_order INTEGER DEFAULT 0,
  is_break INTEGER DEFAULT 0,
  FOREIGN KEY (created_by) REFERENCES employees(id),
  FOREIGN KEY (parent_project_id) REFERENCES projects(id)
);

CREATE TABLE project_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  employee_id INTEGER NOT NULL,
  employee_status TEXT DEFAULT 'active',
  joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  completed_at DATETIME,
  FOREIGN KEY (project_id) REFERENCES projects(id),
  FOREIGN KEY (employee_id) REFERENCES employees(id),
  UNIQUE(project_id, employee_id)
);

CREATE TABLE work_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  icon TEXT,
  color TEXT,
  is_frequent INTEGER DEFAULT 0,
  sort_order INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE time_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  work_category_id INTEGER,
  start_time_utc DATETIME NOT NULL,
  end_time_utc DATETIME,
  note TEXT,
  entry_date DATE,
  synced INTEGER DEFAULT 1,
  FOREIGN KEY (employee_id) REFERENCES employees(id),
  FOREIGN KEY (project_id) REFERENCES projects(id),
  FOREIGN KEY (work_category_id) REFERENCES work_categories(id)
);

CREATE TABLE a1_formats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  month INTEGER NOT NULL,
  year INTEGER NOT NULL,
  quantity REAL NOT NULL,
  note TEXT,
  details TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (employee_id) REFERENCES employees(id),
  FOREIGN KEY (project_id) REFERENCES projects(id)
);

CREATE TABLE check_formats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  month INTEGER NOT NULL,
  year INTEGER NOT NULL,
  quantity REAL NOT NULL,
  note TEXT,
  details TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (employee_id) REFERENCES employees(id),
  FOREIGN KEY (project_id) REFERENCES projects(id)
);

CREATE TABLE change_formats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  month INTEGER NOT NULL,
  year INTEGER NOT NULL,
  quantity REAL NOT NULL,
  note TEXT,
  details TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (employee_id) REFERENCES employees(id),
  FOREIGN KEY (project_id) REFERENCES projects(id)
);

CREATE TABLE work_schedule (
  date TEXT PRIMARY KEY,
  day_type TEXT NOT NULL,
  work_hours INTEGER NOT NULL,
  start_time TEXT,
  end_time TEXT,
  holiday_name TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE custom_hotkeys (
  action TEXT PRIMARY KEY,
  hotkey TEXT NOT NULL,
  description TEXT,
  is_default INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE schema_version (version INTEGER PRIMARY KEY);

CREATE TABLE absences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL,
  absence_type TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  hours REAL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (employee_id) REFERENCES employees(id)
);

CREATE INDEX idx_time_entries_employee_date ON time_entries(employee_id, entry_date);
CREATE INDEX idx_time_entries_project ON time_entries(project_id);
CREATE INDEX idx_formats_project_year ON a1_formats(project_id, year);
CREATE INDEX idx_absences_employee_date ON absences(employee_id, start_date, end_date);
CREATE INDEX idx_projects_created_by ON projects(created_by);
CREATE INDEX idx_project_members_project ON project_members(project_id);
CREATE INDEX idx_project_members_employee ON project_members(employee_id);
CREATE INDEX idx_projects_activity_type ON projects(activity_type);
CREATE INDEX idx_projects_parent ON projects(parent_project_id);

-- Внутренние проекты (Перерыв, Оперативка) + Иная деятельность (заглушка)
INSERT INTO projects (id, name, is_internal, activity_type) VALUES
  (5, 'Перерыв', 1, 'other'),
  (6, 'Оперативка', 1, 'other');

INSERT INTO work_categories (id, name, icon, color, is_frequent, sort_order) VALUES
  (1, '3D модель', '🖥️', '#3b82f6', 1, 1),
  (2, 'Чертежи', '📝', '#06b6d4', 1, 2),
  (3, 'Проверка', '🔍', '#eab308', 1, 3),
  (4, 'Расчёты', '🧮', '#6366f1', 1, 4),
  (5, 'Замеры', '📐', '#f59e0b', 0, 5),
  (6, 'Литература', '📚', '#a855f7', 0, 6),
  (7, 'Совещание', '👥', '#ef4444', 0, 7),
  (8, 'Авторский надзор', '🕵️‍♂️', '#ec4899', 0, 8),
  (9, '3D печать', '🖨️', '#10b981', 0, 9),
  (10, 'Презентация', '📊', '#14b8a6', 0, 10),
  (11, 'Другое', '➕', '#64748b', 0, 11);

INSERT INTO schema_version (version) VALUES (8);
`;
    db.exec(schema);
    const data = db.export();
    fs.writeFileSync(dbPath, Buffer.from(data));
    db.close();
    return true;
  } catch (err) {
    console.error('Ошибка создания БД:', err);
    return false;
  }
}

// ========== Миграции (также параметризованы) ==========
async function migrateDatabase(dbPath) {
  if (!fs.existsSync(dbPath)) return;
  try {
    const SQL = await initSqlJs();
    const buffer = fs.readFileSync(dbPath);
    const db = new SQL.Database(new Uint8Array(buffer));

    // Проверяем поле details в таблицах форматов
    const columns = db.exec("PRAGMA table_info(a1_formats)");
    const colNames = columns.length > 0 ? columns[0].values.map(row => row[1]) : [];
    if (!colNames.includes('details')) {
      db.exec('ALTER TABLE a1_formats ADD COLUMN details TEXT');
      db.exec('ALTER TABLE check_formats ADD COLUMN details TEXT');
      db.exec('ALTER TABLE change_formats ADD COLUMN details TEXT');
    }

    // Проверяем поле position в employees
    const empCols = db.exec("PRAGMA table_info(employees)");
    const empNames = empCols.length > 0 ? empCols[0].values.map(row => row[1]) : [];
    if (!empNames.includes('position')) {
      db.exec('ALTER TABLE employees ADD COLUMN position TEXT');
    }
    // Проверяем поле unit в projects
    const projCols = db.exec("PRAGMA table_info(projects)");
    const projNames = projCols.length > 0 ? projCols[0].values.map(row => row[1]) : [];
    if (!projNames.includes('unit')) {
      db.exec('ALTER TABLE projects ADD COLUMN unit TEXT');
    }

    // Проверяем, существует ли таблица project_members
    const tables = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='project_members'");
    if (tables.length === 0 || tables[0].values.length === 0) {
      db.exec(`CREATE TABLE project_members (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        employee_id INTEGER NOT NULL,
        employee_status TEXT DEFAULT 'active',
        joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        completed_at DATETIME,
        FOREIGN KEY (project_id) REFERENCES projects(id),
        FOREIGN KEY (employee_id) REFERENCES employees(id),
        UNIQUE(project_id, employee_id)
      )`);
      db.exec('CREATE INDEX idx_project_members_project ON project_members(project_id)');
      db.exec('CREATE INDEX idx_project_members_employee ON project_members(employee_id)');

      // Заполняем из существующих данных
      db.exec(`INSERT OR IGNORE INTO project_members (project_id, employee_id)
        SELECT id, created_by FROM projects WHERE created_by IS NOT NULL`);
      db.exec(`INSERT OR IGNORE INTO project_members (project_id, employee_id)
        SELECT DISTINCT project_id, employee_id FROM time_entries
        WHERE employee_id IS NOT NULL AND project_id IS NOT NULL`);
    } else {
      // ТАБЛИЦА СУЩЕСТВУЕТ — проверяем наличие нужных колонок (миграция старой базы)
      const pmCols = db.exec("PRAGMA table_info(project_members)");
      const pmNames = pmCols.length > 0 ? pmCols[0].values.map(row => row[1]) : [];
      if (!pmNames.includes('employee_status')) {
        db.exec("ALTER TABLE project_members ADD COLUMN employee_status TEXT DEFAULT 'active'");
        console.log('[Migration] Добавлена колонка employee_status в project_members');
      }
      if (!pmNames.includes('completed_at')) {
        db.exec("ALTER TABLE project_members ADD COLUMN completed_at DATETIME");
        console.log('[Migration] Добавлена колонка completed_at в project_members');
      }
    }

    db.exec("UPDATE schema_version SET version = 7 WHERE version = 6");
    db.exec("INSERT OR IGNORE INTO schema_version (version) VALUES (7)");

    const data = db.export();
    fs.writeFileSync(dbPath, Buffer.from(data));
    db.close();
  } catch (err) {
    console.error('Ошибка миграции:', err);
  }
}

async function migrateProjectStages(dbPath) {
  if (!fs.existsSync(dbPath)) return;
  try {
    const SQL = await initSqlJs();
    const buffer = fs.readFileSync(dbPath);
    const db = new SQL.Database(new Uint8Array(buffer));
    const tables = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='project_stages'");
    if (tables.length === 0 || tables[0].values.length === 0) {
      db.exec(`CREATE TABLE project_stages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        employee_id INTEGER NOT NULL,
        stage_number INTEGER NOT NULL DEFAULT 1,
        code TEXT, name TEXT, request_number TEXT, production TEXT,
        workshop TEXT, unit TEXT, workshop_rep TEXT, required_works TEXT,
        status TEXT DEFAULT 'active',
        started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        closed_at DATETIME,
        UNIQUE(project_id, employee_id, stage_number)
      )`);
      db.exec('CREATE INDEX idx_stages_project ON project_stages(project_id)');
      db.exec('CREATE INDEX idx_stages_employee ON project_stages(employee_id)');
      // Заполняем начальными стадиями
      db.exec(`INSERT OR IGNORE INTO project_stages (project_id, employee_id, stage_number, code, name, request_number, production, workshop, unit, workshop_rep, required_works, status)
        SELECT pm.project_id, pm.employee_id, 1, p.code, p.name, p.request_number, p.production, p.workshop, p.unit, p.workshop_rep, p.required_works, 'active'
        FROM project_members pm LEFT JOIN projects p ON p.id = pm.project_id`);
    }
    const data = db.export();
    fs.writeFileSync(dbPath, Buffer.from(data));
    db.close();
  } catch (err) {
    console.error('Ошибка миграции project_stages:', err);
  }
}

// ========== Получение экземпляра БД ==========
async function getDbInstance() {
  // Всегда возвращаем актуальный объект из sync-queue — он перечитывается
  // при каждой синхронизации, поэтому не может «застрять» на старом снимке.
  const sqDb = syncQueue.getDb();
  if (sqDb) {
    dbInstance = sqDb;
    return sqDb;
  }

  // Fallback — только если sync-queue ещё не инициализирован
  if (dbInstance) return dbInstance;

  let dbPath = store.get('dbPath');
  if (!dbPath || !fs.existsSync(dbPath)) {
    throw new Error('Путь к БД не задан или файл не существует');
  }

  await ensureDbExists(dbPath);
  await migrateDatabase(dbPath);
  await migrateProjectStages(dbPath);
  await migrations.runMigrations(dbPath);

  const buffer = fs.readFileSync(dbPath);
  const st = fs.statSync(dbPath);
  dbBaseline = { mtimeMs: st.mtimeMs, size: st.size };
  const SQL = await initSqlJs();
  dbInstance = new SQL.Database(new Uint8Array(buffer));
  return dbInstance;
}

async function saveDbInternal(db) {
  const dbPath = store.get('dbPath');
  if (!dbPath) throw new Error('Путь к БД не задан');
  try {
    const cur = fs.statSync(dbPath);
    if (dbBaseline && (cur.mtimeMs !== dbBaseline.mtimeMs || cur.size !== dbBaseline.size)) {
      return { ok: false, conflict: true };
    }
  } catch (e) {}
  const buffer = Buffer.from(db.export());
  atomicWriteFileSync(dbPath, buffer);
  const fresh = fs.statSync(dbPath);
  dbBaseline = { mtimeMs: fresh.mtimeMs, size: fresh.size };
  return { ok: true };
}

// ========== IPC: чтение/запись БД ==========
ipcMain.handle('read-db', async () => {
  // Применяем очередь (если мы лидер) — чтобы рендерер получил свежую БД
  try {
    syncQueue.flushLocalQueue();
    syncQueue.cleanupStaleLock();
    if (syncQueue.tryBecomeLeader()) {
      syncQueue.applyPendingOperations();
      syncQueue.releaseLeaderLock();
    }
  } catch (e) {
    console.error('[read-db] Ошибка применения очереди:', e.message);
  }

  const db = await getDbInstance();
  const arrayBuffer = db.export();
  return arrayBuffer.buffer.slice(arrayBuffer.byteOffset, arrayBuffer.byteOffset + arrayBuffer.byteLength);
});

// ============================================================
// IPC: диалог добавления проекта закрыт (сохранение или отмена)
// Возвращаем окно в трей, если оно было скрыто до открытия
// ============================================================
ipcMain.on('add-project-dialog-closed', () => {
  console.log('[App] Диалог добавления проекта закрыт, wasHidden:', wasHiddenBeforeDialog);
  if (wasHiddenBeforeDialog) {
    // Скрываем окно обратно
    setTimeout(() => {
      if (mainWindow) mainWindow.hide();
      wasHiddenBeforeDialog = false;
    }, 500);
  } else {
    wasHiddenBeforeDialog = false;
  }
});

ipcMain.handle('save-db', async (event, arrayBuffer) => {
  const dbPath = store.get('dbPath');
  if (!dbPath) throw new Error('Путь к БД не задан');

  // Текущая БД (из sync-queue)
  const currentDb = syncQueue.getDb();
  if (!currentDb) return { ok: false, error: 'БД не загружена' };

  const SQL = await initSqlJs();
  const incomingDb = new SQL.Database(new Uint8Array(arrayBuffer));

  // Вычисляем diff между БД на диске и тем, что прислал рендерер
  const ops = computeDiff(currentDb, incomingDb);
  incomingDb.close();

  if (ops.length === 0) {
    return { ok: true, queued: false, diffCount: 0 };
  }

  // Кладём операции в очередь.
  // ЛОКАЛЬНО НЕ ПРИМЕНЯЕМ — этим займётся sync-loop
  // (он перечитает БД с диска и применит все файлы разом).
  const empId = store.get('currentEmployeeId') || 0;
  const fileName = syncQueue.enqueueOperation(empId, '', ops, 'uchet');

  console.log(`[save-db] Поставлено в очередь ${ops.length} операций (файл ${fileName})`);
  return { ok: true, queued: true, diffCount: ops.length, file: fileName };
});

// ========== Настройки (без изменений) ==========
ipcMain.handle('get-settings', () => ({
  dbPath: store.get('dbPath'),
  currentEmployeeId: store.get('currentEmployeeId'),
  timeTrackerPath: store.get('timeTrackerPath'),
  pinnedProjects: store.get('pinnedProjects') || []
}));

ipcMain.handle('set-settings', (event, settings) => {
  if (settings.dbPath !== undefined) store.set('dbPath', settings.dbPath);
  if (settings.currentEmployeeId !== undefined) store.set('currentEmployeeId', settings.currentEmployeeId);
  if (settings.timeTrackerPath !== undefined) store.set('timeTrackerPath', settings.timeTrackerPath);
  if (settings.pinnedProjects !== undefined) store.set('pinnedProjects', settings.pinnedProjects);
  return true;
});

// ========== Отчёты ==========
ipcMain.handle('report:pdf', async (event, html) => {
  const printWin = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true } });
  try {
    await printWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    const data = await printWin.webContents.printToPDF({ printBackground: true, landscape: true });
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Сохранить отчёт PDF',
      defaultPath: 'Отчет.pdf',
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    });
    if (result.canceled || !result.filePath) return { success: false, message: 'Отменено' };
    fs.writeFileSync(result.filePath, data);
    return { success: true, filePath: result.filePath };
  } catch (e) {
    return { success: false, message: e.message };
  } finally {
    if (!printWin.isDestroyed()) printWin.close();
  }
});

ipcMain.handle('report:excel', async (event, aoa, defaultName) => {
  try {
    const XLSX = require('xlsx');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Сохранить отчёт Excel',
      defaultPath: defaultName || 'Отчет.xlsx',
      filters: [{ name: 'Excel файлы', extensions: ['xlsx'] }]
    });
    if (result.canceled || !result.filePath) return { success: false, message: 'Отменено' };
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = (aoa[0] || []).map(() => ({ wch: 20 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Отчет');
    XLSX.writeFile(wb, result.filePath);
    return { success: true, filePath: result.filePath };
  } catch (e) {
    return { success: false, message: e.message };
  }
});

// ========== Запуск TimeTracker ==========
ipcMain.handle('launch-timetracker', () => {
  let ttPath = store.get('timeTrackerPath');
  if (!ttPath || !fs.existsSync(ttPath)) {
    const exeDir = path.dirname(app.getPath('exe'));
    const fallbackPath = path.join(exeDir, 'TimeTracker.exe');
    if (fs.existsSync(fallbackPath)) ttPath = fallbackPath;
    else {
      dialog.showErrorBox('Ошибка', 'Не удалось найти TimeTracker.exe. Укажите путь в настройках.');
      return false;
    }
  }
  const dbPath = store.get('dbPath');
  const userId = store.get('currentEmployeeId');
  if (!dbPath || !userId) {
    dialog.showErrorBox('Ошибка', 'Не задан путь к БД или ID сотрудника.');
    return false;
  }
  exec(`"${ttPath}" --db-path="${dbPath}" --user-id="${userId}"`, (error) => {
    if (error) console.error('Ошибка запуска TimeTracker:', error);
  });
  return true;
});

ipcMain.handle('sync-timetracker', async () => {
  // Старая логика через sync-файлы больше не используется.
  // Всё общение — через sync-queue в main-процессе.
  // Эту функцию оставляем как no-op, чтобы рендерер не падал.
  return true;
});

// ========== IPC для проектов (параметризованные) ==========
ipcMain.handle('get-user-projects', async (event, empId) => {
  const db = await getDbInstance();
  if (!db) return [];
  const stmt = db.prepare(`SELECT DISTINCT p.id, p.name, p.is_internal FROM projects p
    LEFT JOIN project_members pm ON p.id = pm.project_id AND pm.employee_id = ?
    WHERE p.is_archived = 0
      AND (p.is_break IS NULL OR p.is_break = 0)
      AND p.id != 5
      AND (p.is_internal = 1 OR pm.id IS NOT NULL)
    ORDER BY p.is_internal DESC, p.name`);
  stmt.bind([empId]);
  const result = [];
  while (stmt.step()) {
    const row = stmt.getAsObject();
    result.push({ id: row.id, name: row.name, is_internal: row.is_internal });
  }
  stmt.free();
  return result;
});

ipcMain.handle('add-project-member', async (event, projectId, employeeId) => {
  const db = await getDbInstance();
  if (!db) return false;
  try {
    const stmt = db.prepare(`INSERT OR IGNORE INTO project_members (project_id, employee_id) VALUES (?, ?)`);
    stmt.run([projectId, employeeId]);
    stmt.free();
    const saveResult = await saveDbInternal(db);
    return saveResult.ok;
  } catch (e) {
    console.error('Ошибка добавления участника:', e);
    return false;
  }
});

ipcMain.handle('is-project-member', async (event, projectId, employeeId) => {
  const db = await getDbInstance();
  if (!db) return false;
  const stmt = db.prepare(`SELECT id FROM project_members WHERE project_id = ? AND employee_id = ?`);
  stmt.bind([projectId, employeeId]);
  const exists = stmt.step();
  stmt.free();
  return exists;
});

ipcMain.handle('hide-project-for-user', async (event, projectId, employeeId) => {
  const db = await getDbInstance();
  if (!db) return false;
  try {
    const stmt = db.prepare(`DELETE FROM project_members WHERE project_id = ? AND employee_id = ?`);
    stmt.run([projectId, employeeId]);
    stmt.free();
    const saveResult = await saveDbInternal(db);
    return saveResult.ok;
  } catch (e) {
    console.error('Ошибка удаления участника:', e);
    return false;
  }
});

// ========== IPC: НАТИВНЫЕ ДИАЛОГИ ВЫБОРА БД ==========
// ========== IPC: НАТИВНЫЕ ДИАЛОГИ ВЫБОРА БД ==========
ipcMain.handle('dialog:select-db-file', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Выберите файл базы данных',
    filters: [
      { name: 'Базы данных', extensions: ['db', 'sqlite'] },
      { name: 'Все файлы', extensions: ['*'] }
    ],
    properties: ['openFile']
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});
ipcMain.handle('dialog:select-exe', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Выберите файл TimeTracker.exe',
    filters: [{ name: 'Исполняемые файлы', extensions: ['exe'] }],
    properties: ['openFile']
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});


ipcMain.handle('dialog:select-folder', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Выберите папку для создания базы данных',
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

ipcMain.handle('dialog:create-new-db', async (event, folderPath, fileName) => {
  try {
    const fullPath = path.join(folderPath, fileName);

    if (fs.existsSync(fullPath)) {
      const overwrite = await dialog.showMessageBox({
        type: 'warning',
        buttons: ['Да', 'Нет'],
        defaultId: 1,
        title: 'Файл существует',
        message: `Файл "${fileName}" уже существует в этой папке. Перезаписать?`
      });
      if (overwrite.response === 1) {
        return { success: false, canceled: true };
      }
    }

    const created = await ensureDbExists(fullPath);
    if (!created) {
      return { success: false, error: 'Не удалось создать файл базы данных' };
    }

    return { success: true, path: fullPath };
  } catch (err) {
    console.error('[Dialog] Ошибка создания БД:', err);
    return { success: false, error: err.message };
  }
});

// ========== ФАЙЛОВАЯ СИСТЕМА ДЛЯ РЕНДЕРЕРА ==========
ipcMain.handle('file-exists', async (event, filePath) => {
  try {
    const stats = fs.statSync(filePath);
    return { exists: true, stats };
  } catch (e) {
    return { exists: false };
  }
});

ipcMain.handle('path-dirname', (event, p) => path.dirname(p));
ipcMain.handle('path-basename', (event, p) => path.basename(p));

// ========== Создание окна ==========
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    },
    icon: path.join(__dirname, 'icon.ico')
  });
  mainWindow.loadFile('index.html');
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      // Если трея нет (иконка не загрузилась), то закрываем программу полностью
      if (!tray) {
        isQuitting = true;
        app.quit();
        return;
      }
      event.preventDefault();
      mainWindow.hide();
    }
  });

  // Когда окно сворачивается в трей (hide) — останавливаем фоновую синхронизацию
  mainWindow.on('hide', () => {
    stopSyncLoop();
  });

  // Когда окно разворачивается (show) — запускаем цикл и делаем мгновенную проверку
  mainWindow.on('show', () => {
    startSyncLoop();
    runSyncTick(); // Принудительно синхронизируемся прямо сейчас
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

function createTray() {
  const iconPath = path.join(__dirname, 'icon.ico');
  if (!fs.existsSync(iconPath)) {
    console.warn('[App] ВНИМАНИЕ: Иконка icon.ico не найдена. Программа не сможет свернуться в трей.');
    return false;
  }
  tray = new Tray(iconPath);
  const contextMenu = Menu.buildFromTemplate([
    { label: 'Развернуть', click: () => { mainWindow.show(); mainWindow.focus(); } },
    { type: 'separator' },
    { label: 'Выход', click: () => { isQuitting = true; app.quit(); } }
  ]);
  tray.setToolTip('Учёт времени');
  tray.setContextMenu(contextMenu);
  tray.on('double-click', () => {
    mainWindow.show();
    mainWindow.focus();
  });
  return true;
}



// ============================================================
// Single-instance: только один экземпляр «Учёта времени»
// ============================================================
const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  // Второй экземпляр — тихо выходим
  app.quit();
} else {
  app.on('second-instance', (event, argv, workingDirectory) => {
    console.log('[App] second-instance получен');
    console.log('[App] argv =', JSON.stringify(argv));
    console.log('[App] contains --open-add-project:', argv.includes('--open-add-project'));

    // Разворачиваем существующее окно
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }

    // Проверяем флаг --open-add-project
    if (argv.includes('--open-add-project')) {
      console.log('[App] Получен флаг --open-add-project');
      if (appReady && mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('open-add-project');
      } else {
        pendingOpenAddProject = true;
      }
    }
  });
}

app.whenReady().then(async () => {
  // Диагностика: что реально пришло в electron
  console.log('[App] process.argv =', JSON.stringify(process.argv));

  // Инициализируем БД и миграции
  const dbPath = store.get('dbPath');
  if (dbPath && fs.existsSync(dbPath)) {
    try {
      await ensureDbExists(dbPath);
      await migrateDatabase(dbPath);
      await migrateProjectStages(dbPath);
      await migrations.runMigrations(dbPath);

      // Инициализируем sync-queue и запускаем цикл
      // Инициализируем sync-queue и запускаем цикл
      await initSyncQueue();

      // Исцеление старых записей (у которых entry_date = NULL)
      try {
        const db = syncQueue.getDb();
        if (db) {
          // Считаем, сколько записей надо исцелить
          const checkStmt = db.prepare("SELECT COUNT(*) FROM time_entries WHERE (entry_date IS NULL OR entry_date = '') AND start_time_utc IS NOT NULL");
          let cnt = 0;
          if (checkStmt.step()) cnt = checkStmt.get(0);
          checkStmt.free();

          if (cnt > 0) {
            db.run(`
              UPDATE time_entries 
              SET entry_date = SUBSTR(start_time_utc, 1, 10) 
              WHERE (entry_date IS NULL OR entry_date = '') 
                AND start_time_utc IS NOT NULL
            `);
            // Сохраняем изменения на диск
            const buffer = Buffer.from(db.export());
            const tmpPath = dbPath + '.tmp';
            fs.writeFileSync(tmpPath, buffer);
            try { fs.renameSync(tmpPath, dbPath); } catch (e) { console.warn('[DB] Ошибка сохранения исцеления:', e.message); }
            console.log(`[DB] Автоисправление entry_date: обновлено ${cnt} записей`);
          } else {
            console.log('[DB] Автоисправление entry_date: не требуется');
          }
        }
      } catch (e) {
        console.warn('[DB] Ошибка автоисправления entry_date:', e.message);
      }

      // Слушаем блокировку ПК
      powerMonitor.on('lock-screen', () => {
        console.log('[PowerMonitor] Экран заблокирован, синхронизация на паузу');
        stopSyncLoop();
      });
      powerMonitor.on('unlock-screen', () => {
        console.log('[PowerMonitor] Экран разблокирован, запуск синхронизации');
        setTimeout(() => {
          syncQueue.flushLocalQueue();
          startSyncLoop();
        }, 3000);
      });
    } catch (e) {
      console.error('[App] Ошибка инициализации БД:', e.message);
    }
  }

  createWindow();
  createTray();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  // Проверяем аргументы этого запуска
  const cliArgs = process.argv.slice(2);
  const wantOpenAddProject = cliArgs.includes('--open-add-project');

  if (wantOpenAddProject) {
    pendingOpenAddProject = true;
    wasHiddenBeforeDialog = true;
    console.log('[App] Первый запуск с флагом --open-add-project');
  }

  // Ждём готовности рендерера и отправляем флаг.
  // Рендерер сам решит, когда открывать диалог — после выбора пользователя.
  mainWindow.webContents.once('did-finish-load', () => {
    appReady = true;
    console.log('[App] Рендерер готов');

    if (wantOpenAddProject) {
      // Отдаём «желание» рендереру. Он запомнит и откроет диалог
      // после того, как пользователь выберет сотрудника.
      setTimeout(() => {
        if (mainWindow && mainWindow.webContents) {
          console.log('[App] Отправка open-add-project в рендерер');
          mainWindow.webContents.send('open-add-project');
        }
      }, 500);
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  stopSyncLoop();
  try { backupManager.stopScheduler(); } catch (e) {}
});