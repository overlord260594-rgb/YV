// src/modules/projects/actions.js
// Действия над проектами: завершить, вернуть, удалить участие
import { getDb, saveDb } from '../../core/db.js';
import { showAlert, showConfirm } from '../../ui/modal.js';
import { getCurrentUser } from '../../core/auth.js';
import { projRows } from '../../core/utils.js';
import { isProjectFullyArchived } from './utils.js';
import { state } from './list.js';
import { loadProjectsTab } from './index.js';
import { clearCache } from '../calendar/data.js';
import { loadTimerTab } from '../calendar/index.js';

// ========== ЗАВЕРШИТЬ ПРОЕКТ (только для текущего сотрудника) ==========
export async function completeMyProject(projectId) {
  const db = await getDb();
  if (!db) return;
  const empId = getCurrentUser().id;

  if (!await showConfirm('Завершить работу над проектом?\n\nВаше участие будет отмечено как завершённое.\nДанные останутся в архиве.\nЕсли все участники завершат работу, проект перейдёт в общий архив.', {
    title: 'Завершение работы',
    confirmText: 'Завершить'
  })) return;

  // Обновляем статус участия текущего сотрудника
  const updStmt = db.prepare(`
    UPDATE project_members
    SET employee_status = 'completed', completed_at = CURRENT_TIMESTAMP
    WHERE project_id = ? AND employee_id = ?
  `);
  updStmt.run([projectId, empId]);
  updStmt.free();

  // Проверяем, все ли участники завершили
  if (isProjectFullyArchived(db, projectId)) {
    const updProj = db.prepare(`UPDATE projects SET is_archived = 1, archived_at = CURRENT_TIMESTAMP WHERE id = ?`);
    updProj.run([projectId]);
    updProj.free();
    await showAlert('✅ Все участники завершили работу. Проект архивирован.', 'success');
  } else {
    await showAlert('✅ Ваша работа завершена. Ожидайте завершения остальных участников.', 'success');
  }

  await saveDb();
  clearCache();
  state.currentPage = 0;
  await loadProjectsTab();
  await loadTimerTab();
}

// ========== ВЕРНУТЬ ПРОЕКТ В РАБОТУ (для текущего сотрудника) ==========
export async function restoreMyProject(projectId) {
  const db = await getDb();
  if (!db) return;
  const empId = getCurrentUser().id;

  if (!await showConfirm('Вернуть проект в активную работу?\n\nПодтянутся все ранее внесённые время и форматы.', {
    title: 'Возврат в работу',
    confirmText: 'Вернуть'
  })) return;

  const updStmt = db.prepare(`
    UPDATE project_members
    SET employee_status = 'active', completed_at = NULL
    WHERE project_id = ? AND employee_id = ?
  `);
  updStmt.run([projectId, empId]);
  updStmt.free();

  // Снимаем общий архив, если он был
  const updProj = db.prepare(`UPDATE projects SET is_archived = 0, archived_at = NULL WHERE id = ?`);
  updProj.run([projectId]);
  updProj.free();

  await saveDb();
  clearCache();
  state.currentPage = 0;
  await loadProjectsTab();
  await loadTimerTab();
  await showAlert('Проект возвращён в работу', 'success');
}

// ========== УДАЛИТЬ УЧАСТИЕ СОТРУДНИКА ==========
export async function deleteMyParticipation(projectId) {
  const db = await getDb();
  if (!db) return;
  const empId = getCurrentUser().id;

  if (!await showConfirm('Удалить проект у себя?\n\nКак будто вы в нём никогда не участвовали.\nВсе ваши записи времени и форматов по этому проекту будут удалены.', {
    title: 'Удаление проекта',
    confirmText: 'Удалить',
    danger: true
  })) return;

  // Удаляем записи времени
  const delTime = db.prepare(`DELETE FROM time_entries WHERE project_id = ? AND employee_id = ?`);
  delTime.run([projectId, empId]);
  delTime.free();

  // Удаляем форматы
  for (const table of ['a1_formats', 'check_formats', 'change_formats']) {
    const delFmt = db.prepare(`DELETE FROM ${table} WHERE project_id = ? AND employee_id = ?`);
    delFmt.run([projectId, empId]);
    delFmt.free();
  }

  // Удаляем участие
  const delMem = db.prepare(`DELETE FROM project_members WHERE project_id = ? AND employee_id = ?`);
  delMem.run([projectId, empId]);
  delMem.free();

  // Если после этого в проекте не осталось участников — архивируем
  const remaining = projRows(db, `SELECT COUNT(*) as cnt FROM project_members WHERE project_id = ?`, [projectId]);
  if (remaining.length && remaining[0].cnt === 0) {
    const updProj = db.prepare(`UPDATE projects SET is_archived = 1, archived_at = CURRENT_TIMESTAMP WHERE id = ?`);
    updProj.run([projectId]);
    updProj.free();
  }

  await saveDb();
  clearCache();
  state.currentPage = 0;
  await loadProjectsTab();
  await loadTimerTab();
  await showAlert('Проект удалён', 'success');
}

// ========== ПОЛНОЕ УДАЛЕНИЕ ПРОЕКТА (только для руководителя) ==========
export async function hardDeleteProject(projectId) {
  const db = await getDb();
  if (!db) return;
  
  if (!await showConfirm('ВНИМАНИЕ! Это действие навсегда удалит проект и ВСЕ связанные с ним записи времени и форматов у ВСЕХ сотрудников.\\n\\nВы уверены, что хотите удалить проект?', {
    title: 'Полное удаление',
    confirmText: 'Удалить навсегда',
    danger: true
  })) return;

  try {
    const tables = ['time_entries', 'a1_formats', 'check_formats', 'change_formats', 'project_members', 'projects'];
    for (const table of tables) {
      const stmt = db.prepare(`DELETE FROM ${table} WHERE ${table === 'projects' ? 'id' : 'project_id'} = ?`);
      stmt.run([projectId]);
      stmt.free();
    }
    
    await saveDb();
    clearCache();
    state.currentPage = 0;
    await loadProjectsTab();
    await loadTimerTab();
    await showAlert('Проект полностью удалён', 'success');
  } catch (e) {
    console.error('Ошибка удаления проекта:', e);
    await showAlert('Ошибка удаления: ' + e.message, 'error');
  }
}