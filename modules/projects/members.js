// src/modules/projects/members.js
// Управление участниками проекта (вкладка "Участники" в карточке)
import { getDb, saveDb } from '../../core/db.js';
import { showAlert, showConfirm } from '../../ui/modal.js';
import { projRows } from '../../core/utils.js';
import { getActivityLabel, getActivityColor } from './utils.js';

export async function renderMembers(modal, projectId, proj, isManager, isCreator) {
  const db = await getDb();
  if (!db) return;

  // Получаем участников проекта с их статусами
  const members = projRows(db,
    `SELECT pm.employee_id, pm.employee_status, pm.joined_at, pm.completed_at,
            e.name, e.position, e.role
     FROM project_members pm
     JOIN employees e ON e.id = pm.employee_id
     WHERE pm.project_id = ?
     ORDER BY e.name`,
    [projectId]
  );

  const allEmployees = projRows(db,
    `SELECT id, name, position FROM employees WHERE active = 1 ORDER BY name`,
    []
  );

  const memberIds = members.map(m => m.employee_id);

  const content = modal.querySelector('#cardContent');

  let html = `<h4 class="font-semibold text-sm mb-2">Участники проекта</h4>`;
  html += `<div class="mb-3 flex flex-wrap gap-1">`;

  if (members.length) {
    for (const m of members) {
      const isActive = m.employee_status === 'active';
      // Используем базовые эмодзи, которые точно есть в Win 10
      const statusText = isActive ? '⏳ В работе' : '✅ Завершил';
      const statusColor = isActive ? 'text-green-600' : 'text-gray-500';
      const canRemove = (isManager || isCreator) && isActive;

      html += `
        <span class="inline-flex items-center bg-gray-100 rounded px-2 py-1 text-sm">
          ${m.name} <span class="ml-1 text-xs ${statusColor}">(${m.position || ''})</span>
          <span class="ml-2 text-xs ${statusColor}">${statusText}</span>
          ${canRemove ? `<button class="ml-2 text-red-500 hover:text-red-700 remove-member-btn" data-id="${m.employee_id}" title="Удалить">✕</button>` : ''}
        </span>
      `;
    }
  } else {
    html += `<span class="text-gray-500 text-sm">Нет участников</span>`;
  }

  html += `</div>`;

  // Блок добавления участника — доступен создателю или руководителю
  if (isManager || isCreator) {
    const availableEmployees = allEmployees.filter(e => !memberIds.includes(e.id));
    html += `
      <div class="border-t pt-3">
        <label class="block text-sm font-medium mb-1">Добавить участника</label>
        <div class="flex items-center gap-2">
          <select id="addMemberSelect" class="border rounded px-2 py-1 text-sm flex-1 max-w-xs">
            <option value="">-- Выберите сотрудника --</option>
            ${availableEmployees.map(e => `<option value="${e.id}">${e.name} (${e.position || ''})</option>`).join('')}
          </select>
          <button id="addMemberBtn" class="bg-green-500 text-white px-3 py-1 rounded text-sm hover:bg-green-600">➕ Добавить</button>
        </div>
      </div>
    `;
  }

  content.innerHTML = html;

  // Обработчики удаления
  content.querySelectorAll('.remove-member-btn').forEach(btn => {
    btn.addEventListener('click', async function() {
      const empId = parseInt(this.dataset.id);
      if (!await showConfirm(`Удалить участника из проекта?`, {
        title: 'Удаление',
        confirmText: 'Удалить',
        danger: true
      })) return;

      const delStmt = db.prepare("DELETE FROM project_members WHERE project_id = ? AND employee_id = ?");
      delStmt.run([projectId, empId]);
      delStmt.free();
      await saveDb();
      renderMembers(modal, projectId, proj, isManager, isCreator);
    });
  });

  // Обработчик добавления
  const addBtn = content.querySelector('#addMemberBtn');
  if (addBtn) {
    addBtn.addEventListener('click', async () => {
      const sel = content.querySelector('#addMemberSelect');
      const empId = parseInt(sel.value);
      if (!empId) {
        await showAlert('Выберите сотрудника', 'warn');
        return;
      }

      const insStmt = db.prepare(`
        INSERT OR IGNORE INTO project_members (project_id, employee_id, employee_status)
        VALUES (?, ?, 'active')
      `);
      insStmt.run([projectId, empId]);
      insStmt.free();
      await saveDb();
      renderMembers(modal, projectId, proj, isManager, isCreator);
      await showAlert('Участник добавлен', 'success');
    });
  }
}