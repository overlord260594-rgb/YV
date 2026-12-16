// src/modules/formats/index.js
import { getDb, saveDb } from '../../core/db.js';
import { showAlert, showConfirm } from '../../ui/modal.js';
import { projRows } from '../../core/utils.js';
import { FORMAT_COEFFICIENTS, TYPE_COLORS, TYPE_NAMES } from '../../core/constants.js';
import { openFormatDialog } from './dialog.js';

let currentYear = new Date().getFullYear();
let lastUsedMonth = 0;
try { lastUsedMonth = parseInt(localStorage.getItem('formats_last_month') || '0', 10) || 0; } catch (e) {}

// ========== ОСНОВНАЯ ФУНКЦИЯ ЗАГРУЗКИ ВКЛАДКИ ==========
export async function loadFormatsTab() {
    const container = document.getElementById('formatsContent');
    container.innerHTML = `
        <div class="flex justify-between items-center mb-4">
            <h2 class="text-xl font-semibold">Учёт форматов</h2>
            <button id="addFormatBtn" class="bg-blue-500 text-white px-4 py-2 rounded hover:bg-blue-600">➕ Добавить запись</button>
        </div>
        <div class="flex items-center space-x-4 mb-2 text-sm">
            <span class="font-semibold">Типы:</span>
            <span class="inline-flex items-center"><span class="inline-block w-3 h-3 rounded mr-1" style="background-color: ${TYPE_COLORS['a1']};"></span> Разработанные</span>
            <span class="inline-flex items-center"><span class="inline-block w-3 h-3 rounded mr-1" style="background-color: ${TYPE_COLORS['check']};"></span> Проверенные</span>
            <span class="inline-flex items-center"><span class="inline-block w-3 h-3 rounded mr-1" style="background-color: ${TYPE_COLORS['change']};"></span> Изменения</span>
        </div>
        <div class="bg-white rounded shadow p-4 mb-4">
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                    <label class="block text-sm font-medium">Год</label>
                    <select id="formatYear" class="w-full border rounded p-2"></select>
                </div>
                <div>
                    <label class="block text-sm font-medium">Сотрудник</label>
                    <select id="formatEmployee" class="w-full border rounded p-2"></select>
                </div>
                <div>
                    <label class="block text-sm font-medium">Проект</label>
                    <select id="formatProject" class="w-full border rounded p-2"><option value="">Все</option></select>
                </div>
            </div>
            <div class="mt-4 flex space-x-2">
                <button id="applyFormatFilterBtn" class="bg-blue-500 text-white px-4 py-2 rounded hover:bg-blue-600">Применить</button>
                <button id="resetFormatFilterBtn" class="bg-gray-500 text-white px-4 py-2 rounded hover:bg-gray-600">Сбросить</button>
            </div>
        </div>
        <div id="formatsTableContainer" class="bg-white rounded shadow p-4 overflow-x-auto">
            <p class="text-gray-500">Загрузка...</p>
        </div>
    `;
    
    await populateFilters();
    await applyFilters();
    
    document.getElementById('applyFormatFilterBtn').addEventListener('click', applyFilters);
    document.getElementById('resetFormatFilterBtn').addEventListener('click', resetFilters);
    document.getElementById('addFormatBtn').addEventListener('click', () => openFormatDialog(null, null, null, null, null));
}

// ========== ФИЛЬТРЫ ==========
async function populateFilters() {
    const db = await getDb();
    if (!db) return;
    
    const yearSelect = document.getElementById('formatYear');
    yearSelect.innerHTML = '';
    const currYear = new Date().getFullYear();
    for (let y = 2020; y <= currYear + 1; y++) {
        const opt = document.createElement('option');
        opt.value = y;
        opt.textContent = y;
        yearSelect.appendChild(opt);
    }
    yearSelect.value = currYear;
    
    const isManager = window.appState.currentUser.role === 'manager';
    let empQuery = "SELECT id, name FROM employees WHERE active = 1 ORDER BY name";
    let empParams = [];
    if (!isManager) {
        empQuery = "SELECT id, name FROM employees WHERE id = ?";
        empParams = [window.appState.currentUser.id];
    }
    const empRows = projRows(db, empQuery, empParams);
    const empSelect = document.getElementById('formatEmployee');
    empSelect.innerHTML = '';
    empRows.forEach(row => {
        const opt = document.createElement('option');
        opt.value = row.id;
        opt.textContent = row.name;
        empSelect.appendChild(opt);
    });
    if (!isManager) empSelect.value = window.appState.currentUser.id;
    
    const projects = await window.api.getUserProjects(window.appState.currentUser.id);
    const projSelect = document.getElementById('formatProject');
    projSelect.innerHTML = '<option value="">Все</option>';
    projects.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.name;
        projSelect.appendChild(opt);
    });
}

// ========== ПРИМЕНЕНИЕ ФИЛЬТРОВ ==========
export async function applyFilters() {
    const year = parseInt(document.getElementById('formatYear').value);
    const employeeId = document.getElementById('formatEmployee').value;
    const projectId = document.getElementById('formatProject').value;
    const db = await getDb();
    if (!db) return;

    let projectQuery = `SELECT DISTINCT p.id, p.name FROM projects p 
        LEFT JOIN a1_formats a ON p.id = a.project_id AND a.year = ? 
        LEFT JOIN check_formats c ON p.id = c.project_id AND c.year = ? 
        LEFT JOIN change_formats ch ON p.id = ch.project_id AND ch.year = ? 
        WHERE p.is_archived = 0`;
    const projectParams = [year, year, year];
    
    if (employeeId) {
        projectQuery += ` AND (a.employee_id = ? OR c.employee_id = ? OR ch.employee_id = ?)`;
        projectParams.push(employeeId, employeeId, employeeId);
    }
    if (projectId) {
        projectQuery += ` AND p.id = ?`;
        projectParams.push(projectId);
    }
    if (window.appState.currentUser.role !== 'manager') {
        projectQuery += ` AND p.id IN (SELECT project_id FROM project_members WHERE employee_id = ?)`;
        projectParams.push(window.appState.currentUser.id);
    }
    projectQuery += ` ORDER BY p.name`;

    const projectsStmt = db.prepare(projectQuery);
    projectsStmt.bind(projectParams);
    const projects = [];
    while (projectsStmt.step()) {
        projects.push(projectsStmt.getAsObject());
    }
    projectsStmt.free();

    // Собираем записи — СУММИРУЕМ по проекту+месяц+тип
    const tables = ['a1_formats', 'check_formats', 'change_formats'];
    const allRecords = {};
    
    for (const table of tables) {
        let query = `SELECT f.project_id, f.month, f.quantity, f.id, f.details FROM ${table} f WHERE f.year = ?`;
        const queryParams = [year];
        
        if (employeeId) {
            query += ` AND f.employee_id = ?`;
            queryParams.push(employeeId);
        }
        if (projectId) {
            query += ` AND f.project_id = ?`;
            queryParams.push(projectId);
        }
        
        const stmt = db.prepare(query);
        stmt.bind(queryParams);
        while (stmt.step()) {
            const row = stmt.getAsObject();
            const projId = row.project_id;
            const month = row.month;
            const quantity = row.quantity;
            const recordId = row.id;
            const details = row.details ? JSON.parse(row.details) : null;
            const type = table.replace('_formats', '');
            
            if (!allRecords[projId]) allRecords[projId] = {};
            if (!allRecords[projId][month]) allRecords[projId][month] = {};
            
            // СУММИРУЕМ вместо перезаписи
            if (!allRecords[projId][month][type]) {
                allRecords[projId][month][type] = { 
                    quantity: 0, 
                    recordIds: [], 
                    details: [] 
                };
            }
            allRecords[projId][month][type].quantity += quantity;
            allRecords[projId][month][type].recordIds.push(recordId);
            allRecords[projId][month][type].details.push(details);
        }
        stmt.free();
    }

    renderTable(projects, allRecords, year);
}

// ========== ОТРИСОВКА ТАБЛИЦЫ ==========
function renderTable(projects, records, year) {
    const container = document.getElementById('formatsTableContainer');
    if (projects.length === 0) {
        container.innerHTML = '<p class="text-gray-500">Нет проектов с записями за выбранный период</p>';
        return;
    }

    const monthNames = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
    
    let html = `
        <table class="min-w-full border-collapse text-sm formats-table">
            <thead>
                <tr>
                    <th class="border p-2 text-left sticky left-0" style="min-width:150px;">Проект</th>
                    ${monthNames.map(m => `<th class="border p-2 text-center">${m}</th>`).join('')}
                    <th class="border p-2 text-center bg-gray-200">Всего</th>
                </tr>
            </thead>
            <tbody>
    `;

    projects.forEach(proj => {
        const projId = proj.id;
        const projName = proj.name;
        const projRecords = records[projId] || {};
        
        let totalA1 = 0, totalCheck = 0, totalChange = 0;
        
        html += `<tr data-project-id="${projId}">`;
        html += `<td class="border p-2 sticky left-0 font-medium" style="background-color: var(--bg-cell);">${projName}</td>`;
        
        for (let m = 1; m <= 12; m++) {
            const monthRecords = projRecords[m] || {};
            const a1 = monthRecords['a1'];
            const check = monthRecords['check'];
            const change = monthRecords['change'];
            
            const hasAny = a1 || check || change;
            
            if (a1) totalA1 += a1.quantity;
            if (check) totalCheck += check.quantity;
            if (change) totalChange += change.quantity;
            
            let cellContent = '';
            if (hasAny) {
                const tiles = [];
                if (a1) tiles.push({ type: 'a1', value: a1.quantity, ids: a1.recordIds, details: a1.details });
                if (check) tiles.push({ type: 'check', value: check.quantity, ids: check.recordIds, details: check.details });
                if (change) tiles.push({ type: 'change', value: change.quantity, ids: change.recordIds, details: change.details });
                
                cellContent = tiles.map(t => `
                    <span class="inline-block px-2 py-0.5 rounded text-white font-bold text-xs mr-1 mb-1 tile-clickable"
                          style="background-color: ${TYPE_COLORS[t.type]}; cursor: pointer; min-width: 24px;"
                          data-project="${projId}" data-month="${m}" data-type="${t.type}" 
                          data-ids="${JSON.stringify(t.ids)}" data-details='${JSON.stringify(t.details)}'>
                        ${t.value.toFixed(1)}
                    </span>
                `).join('');
            }
            
            html += `<td class="border p-2 text-center">${cellContent}</td>`;
        }
        
        let totalTiles = '';
        if (totalA1 > 0) totalTiles += `<span class="inline-block px-2 py-0.5 rounded text-white font-bold text-xs mr-1" style="background-color: ${TYPE_COLORS['a1']};">${totalA1.toFixed(1)}</span>`;
        if (totalCheck > 0) totalTiles += `<span class="inline-block px-2 py-0.5 rounded text-white font-bold text-xs mr-1" style="background-color: ${TYPE_COLORS['check']};">${totalCheck.toFixed(1)}</span>`;
        if (totalChange > 0) totalTiles += `<span class="inline-block px-2 py-0.5 rounded text-white font-bold text-xs mr-1" style="background-color: ${TYPE_COLORS['change']};">${totalChange.toFixed(1)}</span>`;
        
        html += `<td class="border p-2 text-center font-semibold" style="background-color: var(--bg-table-header);">${totalTiles || ''}</td>`;
        html += `</tr>`;
    });
    
    html += `</tbody></table>
    <div class="mt-2 text-xs text-gray-500">* Клик по плитке для редактирования. ПКМ для контекстного меню.</div>`;
    
    container.innerHTML = html;
    
    container.querySelectorAll('.tile-clickable').forEach(el => {
        el.addEventListener('click', function(e) {
            e.stopPropagation();
            const projectId = parseInt(this.dataset.project);
            const month = parseInt(this.dataset.month);
            const type = this.dataset.type;
            const ids = JSON.parse(this.dataset.ids);
            const details = JSON.parse(this.dataset.details);
            openFormatDialog(projectId, month, type, ids[0] || null, details[0] || null);
        });
        
        el.addEventListener('contextmenu', function(e) {
            e.preventDefault();
            e.stopPropagation();
            const projectId = parseInt(this.dataset.project);
            const month = parseInt(this.dataset.month);
            const type = this.dataset.type;
            const ids = JSON.parse(this.dataset.ids);
            const details = JSON.parse(this.dataset.details);
            showContextMenu(e.clientX, e.clientY, projectId, month, type, ids[0] || null, details[0] || null);
        });
    });
}

// ========== КОНТЕКСТНОЕ МЕНЮ ==========
let contextMenu = null;

function showContextMenu(x, y, projectId, month, type, recordId, details) {
    if (contextMenu) contextMenu.remove();
    contextMenu = document.createElement('div');
    contextMenu.className = 'fixed bg-white rounded shadow-lg border p-1 z-50 text-sm';
    contextMenu.style.left = x + 'px';
    contextMenu.style.top = y + 'px';
    
    const menuItems = [
        { label: 'Редактировать', action: () => openFormatDialog(projectId, month, type, recordId, details) },
        { label: 'Удалить', action: () => deleteFormatRecord(recordId, type), danger: true }
    ];
    
    menuItems.forEach(item => {
        const btn = document.createElement('button');
        btn.textContent = item.label;
        btn.className = `block w-full text-left px-4 py-2 hover:bg-gray-100 ${item.danger ? 'text-red-600' : ''}`;
        btn.addEventListener('click', () => {
            contextMenu.remove();
            contextMenu = null;
            item.action();
        });
        contextMenu.appendChild(btn);
    });
    
    document.body.appendChild(contextMenu);
    setTimeout(() => {
        document.addEventListener('click', closeContextMenu, { once: true });
    }, 10);
}

function closeContextMenu() {
    if (contextMenu) {
        contextMenu.remove();
        contextMenu = null;
    }
}

// ========== УДАЛЕНИЕ ЗАПИСИ ==========
async function deleteFormatRecord(recordId, type) {
    if (!await showConfirm('Удалить запись формата?', {
        title: 'Удаление',
        confirmText: 'Удалить',
        danger: true
    })) return;
    
    const db = await getDb();
    if (!db) return;
    
    const tableName = getTableName(type);
    try {
        const delStmt = db.prepare(`DELETE FROM ${tableName} WHERE id = ?`);
        delStmt.bind([recordId]);
        delStmt.step();
        delStmt.free();
        await saveDb();
        await applyFilters();
    } catch (err) {
        console.error('Ошибка удаления:', err);
        await showAlert('Ошибка: ' + err.message, 'error');
    }
}

function getTableName(type) {
    switch (type) {
        case 'a1': return 'a1_formats';
        case 'check': return 'check_formats';
        case 'change': return 'change_formats';
        default: return 'a1_formats';
    }
}

// ========== СБРОС ФИЛЬТРОВ ==========
function resetFilters() {
    const yearSelect = document.getElementById('formatYear');
    yearSelect.value = new Date().getFullYear();
    const empSelect = document.getElementById('formatEmployee');
    if (window.appState.currentUser.role === 'manager') {
        empSelect.selectedIndex = 0;
    } else {
        empSelect.value = window.appState.currentUser.id;
    }
    document.getElementById('formatProject').value = '';
    applyFilters();
}