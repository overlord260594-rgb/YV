// ============================================================
// backup-manager.js — Автоматическое резервное копирование БД
//
// Разработано для совместной бесконфликтной работы TimeTracker
// и «Учёт времени» в многопользовательской среде.
//
// Механика:
// - Ежедневный автоматический бэкап 1 раз в сутки (файл database_YYYY-MM-DD.db)
// - Распределённый атомарный lock (backup.lock) защищает от гонок
//   при одновременном запуске нескольких копий приложений на общем сетевом диске
// - Безопасная запись через временный файл и atomic rename
// - Проверка сигнатуры SQLite (16 байт 'SQLite format 3\0')
// - Согласование с sync-queue (ожидание завершения транзакций лидера)
// - Автоматическая ротация архива: хранение бэкапов за последние 14 дней
// ============================================================

const fs = require('fs');
const path = require('path');
const { shell } = require('electron');

let currentDbPath = '';
let getDatabaseInstance = null;
let schedulerTimer = null;
let initialDelayTimer = null;
const RETENTION_DAYS = 14;

/**
 * Логирование действий резервного копирования
 */
function log(msg) {
  console.log(`[BackupManager] ${msg}`);
}

/**
 * Форматирование локальной даты YYYY-MM-DD
 */
function getLocalDateString(d = new Date()) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Форматирование локального времени HH-mm-ss
 */
function getLocalTimeString(d = new Date()) {
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  const s = String(d.getSeconds()).padStart(2, '0');
  return `${h}-${m}-${s}`;
}

/**
 * Человекопонятный размер файла
 */
function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

/**
 * Получить путь к папке бэкапов для текущей БД
 */
function getBackupDirectory(dbPath = currentDbPath) {
  if (!dbPath) return '';
  return path.join(path.dirname(dbPath), 'backups');
}

/**
 * Проверка валидности заголовка SQLite
 */
function isValidSqliteHeader(buffer) {
  if (!buffer || buffer.length < 16) return false;
  const header = buffer.slice(0, 16).toString('utf8');
  return header.startsWith('SQLite format 3');
}

/**
 * Ожидание освобождения lock-файла sync-queue (если лидер пишет)
 */
async function waitForSyncQueueLock(dbPath, maxWaitMs = 3000) {
  const lockPath = path.join(path.dirname(dbPath), 'lock', 'apply.lock');
  const startTime = Date.now();

  while (fs.existsSync(lockPath)) {
    try {
      const st = fs.statSync(lockPath);
      // Если lock старше 60 сек — он брошен, не ждем
      if (Date.now() - st.mtimeMs > 60000) {
        break;
      }
    } catch (_) {
      break;
    }

    if (Date.now() - startTime >= maxWaitMs) {
      log('Превышено время ожидания lock sync-queue, продолжаем создание бэкапа');
      break;
    }
    await new Promise(r => setTimeout(r, 300));
  }
}

/**
 * Попытка захватить распределённый lock резервного копирования
 */
function acquireBackupLock(backupDir) {
  const lockFile = path.join(backupDir, 'backup.lock');
  try {
    fs.writeFileSync(
      lockFile,
      JSON.stringify({ pid: process.pid, time: Date.now(), iso: new Date().toISOString() }),
      { flag: 'wx' }
    );
    return { acquired: true, lockFile };
  } catch (err) {
    if (err.code === 'EEXIST') {
      try {
        const content = fs.readFileSync(lockFile, 'utf8');
        const parsed = JSON.parse(content);
        // Если lock старше 2 минут — считаем зависшим от упавшего процесса
        if (Date.now() - parsed.time > 120000) {
          log('Обнаружен устаревший backup.lock (>2 мин), принудительно пересоздаём');
          try { fs.unlinkSync(lockFile); } catch (_) {}
          fs.writeFileSync(
            lockFile,
            JSON.stringify({ pid: process.pid, time: Date.now(), iso: new Date().toISOString() }),
            { flag: 'wx' }
          );
          return { acquired: true, lockFile };
        }
      } catch (_) {}
      return { acquired: false, lockFile, inProgress: true };
    }
    log(`Не удалось захватить backup.lock: ${err.message}`);
    return { acquired: false, lockFile, error: err.message };
  }
}

/**
 * Освобождение lock резервного копирования
 */
function releaseBackupLock(lockFile) {
  if (!lockFile) return;
  try {
    if (fs.existsSync(lockFile)) {
      fs.unlinkSync(lockFile);
    }
  } catch (_) {}
}

/**
 * Автоматическая очистка старых бэкапов (старше retentionDays)
 */
function cleanupOldBackups(backupDir, retentionDays = RETENTION_DAYS) {
  try {
    if (!fs.existsSync(backupDir)) return;
    const files = fs.readdirSync(backupDir);
    const now = Date.now();
    const maxAgeMs = retentionDays * 24 * 60 * 60 * 1000;

    let deletedCount = 0;
    for (const file of files) {
      if (!file.startsWith('database_') || !file.endsWith('.db')) continue;
      const fullPath = path.join(backupDir, file);
      try {
        const st = fs.statSync(fullPath);
        if (now - st.mtimeMs > maxAgeMs) {
          fs.unlinkSync(fullPath);
          deletedCount++;
          log(`Удалена устаревшая копия: ${file}`);
        }
      } catch (_) {}
    }
    if (deletedCount > 0) {
      log(`Очистка ротации: удалено ${deletedCount} старых копий (срок хранения ${retentionDays} дн.)`);
    }
  } catch (e) {
    log(`Ошибка при ротации бэкапов: ${e.message}`);
  }
}

/**
 * Выполнить резервное копирование
 * @param {boolean} isManual — ручной запуск пользователем (создаст копию даже если за сегодня уже есть)
 */
async function performDailyBackup(isManual = false) {
  const dbPath = currentDbPath;
  if (!dbPath) {
    return { ok: false, error: 'db_path_not_set' };
  }

  const backupDir = getBackupDirectory(dbPath);
  if (!backupDir) {
    return { ok: false, error: 'backup_dir_error' };
  }

  // Создаём папку backups, если её ещё нет
  if (!fs.existsSync(backupDir)) {
    try {
      fs.mkdirSync(backupDir, { recursive: true });
    } catch (e) {
      log(`Не удалось создать папку бэкапов ${backupDir}: ${e.message}`);
      return { ok: false, error: e.message };
    }
  }

  const todayStr = getLocalDateString();
  let targetFilename = `database_${todayStr}.db`;
  let targetPath = path.join(backupDir, targetFilename);

  // Для ежедневного авто-бэкапа: если за сегодня копия УЖЕ есть — пропускаем без ошибок
  if (!isManual && fs.existsSync(targetPath)) {
    try {
      const st = fs.statSync(targetPath);
      if (st.size > 0) {
        log(`Ежедневная копия за ${todayStr} уже создана (${formatBytes(st.size)}). Пропуск.`);
        return {
          ok: true,
          skipped: true,
          path: targetPath,
          filename: targetFilename,
          size: st.size,
          sizeFormatted: formatBytes(st.size),
          date: todayStr
        };
      }
    } catch (_) {}
  }

  // Если это ручной запуск и копия за сегодня уже есть — добавляем временную метку
  if (isManual && fs.existsSync(targetPath)) {
    const timeStr = getLocalTimeString();
    targetFilename = `database_${todayStr}_${timeStr}.db`;
    targetPath = path.join(backupDir, targetFilename);
  }

  // Захватываем lock
  const lockResult = acquireBackupLock(backupDir);
  if (!lockResult.acquired) {
    if (lockResult.inProgress) {
      log('Другой процесс (TimeTracker или «Учёт времени») прямо сейчас выполняет бэкап. Ожидание.');
      return { ok: true, inProgress: true };
    }
    return { ok: false, error: lockResult.error || 'lock_failed' };
  }

  try {
    // Ждём завершения возможных параллельных транзакций sync-queue
    await waitForSyncQueueLock(dbPath);

    let buffer = null;

    // Вариант 1: Экспорт из in-memory базы данных, если доступен
    if (typeof getDatabaseInstance === 'function') {
      try {
        const memDb = getDatabaseInstance();
        if (memDb && typeof memDb.export === 'function') {
          const uint8 = memDb.export();
          buffer = Buffer.from(uint8);
        }
      } catch (e) {
        log(`Не удалось экспортировать из in-memory БД, читаем с диска: ${e.message}`);
      }
    }

    // Вариант 2: Чтение напрямую с диска
    if (!buffer) {
      if (!fs.existsSync(dbPath)) {
        throw new Error(`Файл базы данных не найден: ${dbPath}`);
      }
      buffer = fs.readFileSync(dbPath);
    }

    // Проверяем валидность заголовка SQLite
    if (!isValidSqliteHeader(buffer)) {
      throw new Error('Файл базы данных повреждён или не является корректной базой SQLite');
    }

    // Атомарная запись: пишем во временный файл .tmp_<pid>_<timestamp>
    const tmpPath = path.join(backupDir, `database_${todayStr}.db.tmp_${process.pid}_${Date.now()}`);
    fs.writeFileSync(tmpPath, buffer);

    // Атомарное переименование
    fs.renameSync(tmpPath, targetPath);

    const st = fs.statSync(targetPath);
    log(`✓ Резервная копия успешно создана: ${targetFilename} (${formatBytes(st.size)})`);

    // Автоматическая ротация старых копий
    cleanupOldBackups(backupDir, RETENTION_DAYS);

    return {
      ok: true,
      path: targetPath,
      filename: targetFilename,
      size: st.size,
      sizeFormatted: formatBytes(st.size),
      date: todayStr
    };
  } catch (error) {
    log(`ОШИБКА создания резервной копии: ${error.message}`);
    return { ok: false, error: error.message };
  } finally {
    releaseBackupLock(lockResult.lockFile);
  }
}

/**
 * Получить список существующих резервных копий
 */
function getBackupList(dbPath = currentDbPath) {
  const backupDir = getBackupDirectory(dbPath);
  if (!backupDir || !fs.existsSync(backupDir)) {
    return [];
  }

  try {
    const files = fs.readdirSync(backupDir);
    const todayStr = getLocalDateString();
    const list = [];

    for (const file of files) {
      if (!file.startsWith('database_') || !file.endsWith('.db')) continue;
      const fullPath = path.join(backupDir, file);
      try {
        const st = fs.statSync(fullPath);
        // Извлекаем дату из имени database_YYYY-MM-DD...
        const match = file.match(/database_(\d{4}-\d{2}-\d{2})/);
        const dateStr = match ? match[1] : '';

        list.push({
          filename: file,
          path: fullPath,
          size: st.size,
          sizeFormatted: formatBytes(st.size),
          date: dateStr,
          isToday: dateStr === todayStr,
          mtime: st.mtime
        });
      } catch (_) {}
    }

    // Сортируем: сначала самые свежие
    list.sort((a, b) => b.mtime - a.mtime);
    return list;
  } catch (e) {
    log(`Ошибка чтения списка бэкапов: ${e.message}`);
    return [];
  }
}

/**
 * Получить общий статус подсистемы бэкапов
 */
function getBackupStatus(dbPath = currentDbPath) {
  const backupDir = getBackupDirectory(dbPath);
  const todayStr = getLocalDateString();
  const list = getBackupList(dbPath);
  const todayBackup = list.find(b => b.isToday);

  return {
    backupDir,
    todayBackupExists: Boolean(todayBackup),
    todayBackup: todayBackup || null,
    totalBackups: list.length,
    retentionDays: RETENTION_DAYS,
    dbPath
  };
}

/**
 * Открыть папку с резервными копиями в проводнике Windows
 */
async function openBackupFolder(dbPath = currentDbPath) {
  const backupDir = getBackupDirectory(dbPath);
  if (!backupDir) return false;
  if (!fs.existsSync(backupDir)) {
    try { fs.mkdirSync(backupDir, { recursive: true }); } catch (_) {}
  }
  try {
    await shell.openPath(backupDir);
    return true;
  } catch (e) {
    log(`Ошибка открытия папки: ${e.message}`);
    return false;
  }
}

/**
 * Инициализация и запуск фонового расписания
 */
function init(dbPath, getDbFn) {
  currentDbPath = dbPath || '';
  getDatabaseInstance = getDbFn || null;

  stopScheduler();

  if (!currentDbPath) {
    log('Путь к БД пока не задан, откладываем запуск бэкапов');
    return;
  }

  log(`Инициализирован для БД: ${currentDbPath}`);
  log(`Папка резервных копий: ${getBackupDirectory()}`);

  // Первый запуск — через 5 секунд после старта приложения,
  // чтобы не нагружать старт и дождаться полной инициализации
  initialDelayTimer = setTimeout(async () => {
    try {
      await performDailyBackup(false);
    } catch (e) {
      log(`Ошибка автобэкапа при старте: ${e.message}`);
    }
  }, 5000);

  // Периодическая проверка — каждый 1 час (3600000 мс)
  // При смене даты в полночь автоматически создаст бэкап за новый день
  schedulerTimer = setInterval(async () => {
    try {
      await performDailyBackup(false);
    } catch (e) {
      log(`Ошибка периодического бэкапа: ${e.message}`);
    }
  }, 3600000);
}

/**
 * Остановка планировщика (при завершении работы)
 */
function stopScheduler() {
  if (initialDelayTimer) {
    clearTimeout(initialDelayTimer);
    initialDelayTimer = null;
  }
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

module.exports = {
  init,
  performDailyBackup,
  getBackupList,
  getBackupStatus,
  openBackupFolder,
  stopScheduler,
  getBackupDirectory,
  formatBytes
};
