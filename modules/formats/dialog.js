// src/modules/formats/dialog.js
import { getDb, saveDb } from '../../core/db.js';
import { showAlert, showConfirm } from '../../ui/modal.js';
import { FORMAT_COEFFICIENTS, TYPE_COLORS, TYPE_NAMES } from '../../core/constants.js';
import { applyFilters } from './index.js';
import { getCurrentUser } from '../../core/auth.js';

let lastUsedMonth = 0;
try { lastUsedMonth = parseInt(localStorage.getItem('formats_last_month') || '0', 10) || 0; } catch (e) {}

function getTableName(type) {
    switch (type) {
        case 'a1': return 'a1_formats';
        case 'check': return 'check_formats';
        case 'change': return 'change_formats';
        default: return 'a1_formats';
    }
}

export async function openFormatDialog(projectId, month, type, recordId, details) {
    const db = await getDb();
    if (!db) {
        await showAlert('База данных не загружена', 'error');
        return;
    }

    const year = parseInt(document.getElementById('formatYear').value);
    const employeeId = document.getElementById('formatEmployee').value;
    
    let finalEmployeeId = employeeId;
    if (!finalEmployeeId) {
        const currentUser = getCurrentUser();
        finalEmployeeId = currentUser.id;
    }

    console.log('[DIALOG OPEN] projectId:', projectId, 'month:', month, 'type:', type, 'finalEmployeeId:', finalEmployeeId);

    // Режим редактирования (открыли через ячейку)
    const isEditMode = !!projectId && !!month;

    // Получаем проекты проектной деятельности (без Оперативки/Перерыва)
    let projects = [];
    if (!isEditMode) {
        const query = `
            SELECT p.id, p.name 
            FROM projects p
            JOIN project_members pm ON p.id = pm.project_id AND pm.employee_id = ?
            WHERE p.is_archived = 0 
              AND p.is_internal = 0 
              AND p.activity_type != 'other'
            ORDER BY p.name
        `;
        const stmt = db.prepare(query);
        stmt.bind([parseInt(finalEmployeeId)]);
        while (stmt.step()) {
            const row = stmt.getAsObject();
            projects.push([row.id, row.name]);
        }
        if (projects.length === 0) {
            const allQuery = `SELECT id, name FROM projects WHERE is_archived = 0 AND is_internal = 0 ORDER BY name`;
            const allStmt = db.prepare(allQuery);
            while (allStmt.step()) {
                const row = allStmt.getAsObject();
                projects.push([row.id, row.name]);
            }
            allStmt.free();
        }

        if (projects.length === 0) {
            await showAlert('Нет доступных проектов проектной деятельности', 'warn');
            return;
        }
    }

    // Функция загрузки записей ТОЛЬКО текущего сотрудника
    async function loadEntriesFromDb(database, projId, mth, yr, empId) {
        const entries = [];
        const tables = ['a1_formats', 'check_formats', 'change_formats'];
        
        for (const table of tables) {
            let query = `SELECT id, quantity, details, note, project_id, month, year FROM ${table} WHERE project_id = ? AND year = ? AND employee_id = ?`;
            const params = [projId, yr, empId];
            
            if (mth) {
                query += ` AND month = ?`;
                params.push(mth);
            }
            
            const stmt = database.prepare(query);
            stmt.bind(params);
            while (stmt.step()) {
                const row = stmt.getAsObject();
                const t = table.replace('_formats', '');
                const detailsObj = row.details ? JSON.parse(row.details) : null;
                entries.push({
                    id: row.id,
                    quantity: row.quantity,
                    details: detailsObj,
                    note: row.note || '',
                    project_id: row.project_id,
                    month: row.month,
                    year: row.year,
                    type: t,
                    _source: 'db'
                });
            }
            stmt.free();
        }
        return entries;
    }

    let dialogEntries = [];
    let initialProjectId = projectId;
    let initialMonth = month || lastUsedMonth || (new Date().getMonth() + 1);

    if (isEditMode) {
        // Режим редактирования — грузим записи текущего сотрудника ТОЛЬКО за этот месяц
        dialogEntries = await loadEntriesFromDb(db, projectId, month, year, finalEmployeeId);
    } else {
        // Режим добавления — грузим записи первого проекта за ВЕСЬ ГОД
        initialProjectId = projects[0][0];
        dialogEntries = await loadEntriesFromDb(db, initialProjectId, null, year, finalEmployeeId);
    }

    console.log('[DIALOG] Загружено записей:', dialogEntries.length);

    const monthNames = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50';
    modal.innerHTML = `
        <div class="bg-white rounded-lg w-[950px] h-[85vh] flex flex-col shadow-xl">
            <div class="p-4 border-b flex-shrink-0">
                <h3 class="text-lg font-bold">${isEditMode ? 'Редактирование форматов' : 'Добавление форматов'}</h3>
            </div>

            <div class="flex-1 overflow-y-auto p-6 space-y-4">
                <div class="grid grid-cols-4 gap-4">
                    <div>
                        <label class="block text-sm font-medium mb-1">Проект</label>
                        ${isEditMode 
                            ? `<input type="text" value="${db.exec(`SELECT name FROM projects WHERE id = ${projectId}`)[0]?.values?.[0]?.[0] || ''}" disabled class="w-full border rounded px-2 py-1 bg-gray-100">` 
                            : `<select id="dialogProjectSelect" class="w-full border rounded px-2 py-1">
                                ${projects.map(p => `<option value="${p[0]}" ${p[0] == initialProjectId ? 'selected' : ''}>${p[1]}</option>`).join('')}
                               </select>`
                        }
                    </div>
                    <div>
                        <label class="block text-sm font-medium mb-1">Тип</label>
                        <select id="dialogTypeSelect" class="w-full border rounded px-2 py-1">
                            <option value="a1" ${type === 'a1' ? 'selected' : ''}>Разработанные</option>
                            <option value="check" ${type === 'check' ? 'selected' : ''}>Проверенные</option>
                            <option value="change" ${type === 'change' ? 'selected' : ''}>Изменения</option>
                        </select>
                    </div>
                    <div>
                        <label class="block text-sm font-medium mb-1">Месяц (для новых)</label>
                        <select id="dialogMonthSelect" class="w-full border rounded px-2 py-1">
                            ${monthNames.map((m, i) => `<option value="${i+1}" ${i+1 == initialMonth ? 'selected' : ''}>${m}</option>`).join('')}
                        </select>
                    </div>
                    <div id="changeCardField" style="${type === 'change' ? 'display:block' : 'display:none'}">
                        <label class="block text-sm font-medium mb-1">Карточка изменений</label>
                        <input id="dialogChangeCard" type="text" class="w-full border rounded px-2 py-1" placeholder="Номер">
                    </div>
                </div>

                <div class="border rounded p-3 bg-gray-50">
                    <h4 class="font-semibold text-sm mb-2">Добавление с чертежами</h4>
                    <div class="grid grid-cols-4 gap-2">
                        <input id="dialogDesignation" type="text" placeholder="Обозначение" class="border rounded px-2 py-1 text-sm">
                        <input id="dialogName" type="text" placeholder="Наименование" class="border rounded px-2 py-1 text-sm">
                        <div>
                            <select id="dialogFormatSelect" class="w-full border rounded px-2 py-1 text-sm">
                                ${Object.keys(FORMAT_COEFFICIENTS).map(f => `<option value="${f}">${f} (${FORMAT_COEFFICIENTS[f].toFixed(2)})</option>`).join('')}
                            </select>
                            <button id="dialogAddFormatBtn" class="mt-1 text-blue-500 hover:text-blue-700 text-xs">+ Добавить ещё формат</button>
                        </div>
                        <button id="addDrawingBtn" class="bg-green-500 text-white px-3 py-1 rounded text-sm hover:bg-green-600 self-start mt-0.5">Добавить чертёж</button>
                    </div>
                    <div id="additionalFormatsContainer" class="mt-2 space-y-1"></div>
                </div>

                <div class="border rounded p-3 bg-gray-50">
                    <h4 class="font-semibold text-sm mb-2">Добавление без чертежа</h4>
                    <div class="grid grid-cols-3 gap-2 items-end">
                        <div>
                            <label class="block text-xs mb-1">Коэффициент</label>
                            <input id="dialogManualCoeff" type="number" step="0.1" min="0" placeholder="2.5" class="w-full border rounded px-2 py-1 text-sm">
                        </div>
                        <button id="addManualBtn" class="bg-blue-500 text-white px-3 py-1 rounded text-sm hover:bg-blue-600">Добавить без чертежа</button>
                    </div>
                </div>

                <div class="border rounded p-3">
                    <h4 class="font-semibold text-sm mb-2">Записи по проекту</h4>
                    <div class="overflow-x-auto max-h-[300px] border rounded">
                        <table class="min-w-full text-sm">
                            <thead class="bg-gray-50 sticky top-0 z-10">
                                <tr>
                                    <th class="p-2 text-left border-b">Тип</th>
                                    <th class="p-2 text-left border-b">Обозначение</th>
                                    <th class="p-2 text-left border-b">Наименование</th>
                                    <th class="p-2 text-left border-b">Карточка</th>
                                    <th class="p-2 text-left border-b">Коэфф.</th>
                                    <th class="p-2 text-left border-b">Форматы</th>
                                    <th class="p-2 text-left border-b">Месяц</th>
                                    <th class="p-2 text-center border-b">Действия</th>
                                </tr>
                            </thead>
                            <tbody id="dialogEntriesBody"></tbody>
                        </table>
                    </div>
                    <div class="mt-2 text-sm font-bold text-right pr-2">
                        Итого: <span id="dialogTotalCoeff">0.00</span>
                    </div>
                </div>
            </div>

            <div class="p-4 border-t bg-white flex justify-end space-x-2 flex-shrink-0 rounded-b-lg">
                <button id="dialogCancelBtn" class="bg-gray-300 px-4 py-2 rounded hover:bg-gray-400 text-sm">Отмена</button>
                <button id="dialogSaveBtn" class="bg-blue-500 text-white px-4 py-2 rounded hover:bg-blue-600 text-sm">Сохранить и закрыть</button>
            </div>
        </div>
    `;
    
    const _originalRemove = modal.remove.bind(modal);
    modal.remove = () => {
      window.isModalOpen = false;
      _originalRemove();
    };
    
    document.body.appendChild(modal);
    window.isModalOpen = true;

    let currentType = type || 'a1';

    function renderEntries() {
        const tbody = modal.querySelector('#dialogEntriesBody');
        tbody.innerHTML = dialogEntries.map((entry, idx) => {
            const details = entry.details || { sheets: [] };
            const sheets = details.sheets || [];
            const firstSheet = sheets[0] || {};
            const formats = sheets.map(s => s.format).join('; ');
            const designation = firstSheet.designation || '';
            const name = firstSheet.name || '';
            const changeCard = details.changeCard || '';
            const monthName = monthNames[entry.month - 1] || entry.month;
            const typeName = TYPE_NAMES[entry.type] || entry.type;
            const color = TYPE_COLORS[entry.type] || '#888';
            const isNew = !entry.id;

            return `
                <tr class="hover:bg-gray-50 ${isNew ? 'bg-blue-50' : ''}" data-index="${idx}">
                    <td class="p-2 border-b"><span class="inline-block w-3 h-3 rounded mr-1" style="background-color: ${color};"></span>${typeName}</td>
                    <td class="p-2 border-b">${designation}</td>
                    <td class="p-2 border-b">${name}</td>
                    <td class="p-2 border-b">${changeCard}</td>
                    <td class="p-2 border-b font-mono">${entry.quantity.toFixed(2)}</td>
                    <td class="p-2 border-b text-xs text-gray-500">${formats || '—'}</td>
                    <td class="p-2 border-b">${monthName}</td>
                    <td class="p-2 border-b text-center whitespace-nowrap">
                        <button class="edit-entry-btn text-blue-500 hover:text-blue-700 text-xs mr-1" title="Редактировать">✏️</button>
                        <button class="delete-entry-btn text-red-500 hover:text-red-700 text-xs" title="Удалить">✕</button>
                    </td>
                </tr>
            `;
        }).join('');

        const total = dialogEntries.reduce((sum, e) => sum + e.quantity, 0);
        modal.querySelector('#dialogTotalCoeff').textContent = total.toFixed(2);

        tbody.querySelectorAll('.edit-entry-btn').forEach(btn => {
            btn.addEventListener('click', function () {
                const index = parseInt(this.closest('tr').dataset.index);
                editEntry(index);
            });
        });

        tbody.querySelectorAll('.delete-entry-btn').forEach(btn => {
            btn.addEventListener('click', async function () {
                const index = parseInt(this.closest('tr').dataset.index);
                dialogEntries.splice(index, 1);
                renderEntries();
            });
        });
    }

    // Автосохранение при смене проекта (только для режима добавления)
    async function autoSaveCurrentState() {
        if (dialogEntries.length === 0) return;

        const byProject = {};
        dialogEntries.forEach(e => {
            if (!byProject[e.project_id]) byProject[e.project_id] = [];
            byProject[e.project_id].push(e);
        });

        const db = await getDb();
        if (!db) return;

        try {
            for (const [pid, entries] of Object.entries(byProject)) {
                // Удаляем за ВЕСЬ ГОД (режим добавления)
                const tables = ['a1_formats', 'check_formats', 'change_formats'];
                for (const table of tables) {
                    const delStmt = db.prepare(`DELETE FROM ${table} WHERE project_id = ? AND year = ? AND employee_id = ?`);
                    delStmt.run([parseInt(pid), year, finalEmployeeId]);  // <-- run() вместо step()
                    delStmt.free();
                }

                for (const entry of entries) {
                    const tableName = getTableName(entry.type);
                    const detailsJson = entry.details ? JSON.stringify(entry.details) : null;
                    const note = entry.details?.note || '';
                    
                    const insStmt = db.prepare(`
                        INSERT INTO ${tableName} (employee_id, project_id, month, year, quantity, details, note)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                    `);
                    insStmt.run([finalEmployeeId, parseInt(pid), entry.month, year, entry.quantity, detailsJson, note]);  // <-- run()
                    insStmt.free();
                }
            }
            await saveDb();
            
            const newEntries = [];
            const uniqueProjectIds = [...new Set(Object.keys(byProject).map(Number))];
            for (const pid of uniqueProjectIds) {
                const loaded = await loadEntriesFromDb(db, pid, null, year, finalEmployeeId);
                newEntries.push(...loaded);
            }
            dialogEntries = newEntries;
            renderEntries();
        } catch (err) {
            console.error('Ошибка автосохранения:', err);
        }
    }

    function editEntry(index) {
        const entry = dialogEntries[index];
        const details = entry.details || { sheets: [] };
        const sheets = details.sheets || [];

        const subModal = document.createElement('div');
        subModal.className = 'fixed inset-0 bg-black bg-opacity-30 flex items-center justify-center';
        subModal.style.zIndex = '999999'; // Принудительно задаем слой поверх всего
        subModal.style.pointerEvents = 'auto';
        subModal.innerHTML = `
            <div class="bg-white rounded-lg p-4 w-[550px] max-h-[80vh] overflow-y-auto shadow-2xl">
                <h4 class="font-semibold mb-3 text-lg">Редактирование записи</h4>
                <div class="space-y-3">
                    <div class="grid grid-cols-2 gap-2">
                        <div>
                            <label class="text-xs text-gray-500">Обозначение</label>
                            <input id="editDesignation" type="text" value="${sheets[0]?.designation || ''}" class="w-full border rounded px-2 py-1 text-sm">
                        </div>
                        <div>
                            <label class="text-xs text-gray-500">Наименование</label>
                            <input id="editName" type="text" value="${sheets[0]?.name || ''}" class="w-full border rounded px-2 py-1 text-sm">
                        </div>
                    </div>
                    <div>
                        <label class="text-xs text-gray-500 block mb-1">Форматы</label>
                        <div id="editFormatsContainer" class="space-y-1">
                            ${sheets.map((s, idx) => `
                                <div class="flex items-center space-x-2">
                                    <select class="edit-format-select w-full border rounded px-2 py-1 text-sm" data-index="${idx}">
                                        ${Object.keys(FORMAT_COEFFICIENTS).map(f => `<option value="${f}" ${s.format === f ? 'selected' : ''}>${f} (${FORMAT_COEFFICIENTS[f].toFixed(2)})</option>`).join('')}
                                    </select>
                                    <button class="remove-format-btn text-red-500 hover:text-red-700 text-xs px-1">✕</button>
                                </div>
                            `).join('')}
                        </div>
                        <button id="addEditFormatBtn" class="mt-2 text-blue-500 hover:text-blue-700 text-xs">+ Добавить формат</button>
                    </div>
                    <div class="grid grid-cols-2 gap-2">
                        <div>
                            <label class="text-xs text-gray-500">Коэффициент</label>
                            <div id="editCoeffDisplay" class="font-mono font-bold text-lg">${entry.quantity.toFixed(2)}</div>
                        </div>
                        <div>
                            <label class="text-xs text-gray-500">Месяц</label>
                            <select id="editMonthSelect" class="w-full border rounded px-2 py-1 text-sm">
                                ${monthNames.map((m, i) => `<option value="${i+1}" ${i+1 === entry.month ? 'selected' : ''}>${m}</option>`).join('')}
                            </select>
                        </div>
                    </div>
                    ${entry.type === 'change' ? `
                        <div>
                            <label class="text-xs text-gray-500">Номер карточки изменений</label>
                            <input id="editChangeCard" type="text" value="${details.changeCard || ''}" class="w-full border rounded px-2 py-1 text-sm">
                        </div>
                    ` : ''}
                </div>
                <div class="mt-4 flex justify-end space-x-2 pt-2 border-t">
                    <button id="editCancelBtn" class="bg-gray-300 px-3 py-1.5 rounded text-sm hover:bg-gray-400">Отмена</button>
                    <button id="editSaveBtn" class="bg-blue-500 text-white px-3 py-1.5 rounded text-sm hover:bg-blue-600">Сохранить изменения</button>
                </div>
            </div>
        `;
        
        const _subRemove = subModal.remove.bind(subModal);
        subModal.remove = () => {
          window.isModalOpen = false;
          _subRemove();
        };
        
        document.body.appendChild(subModal);
        window.isModalOpen = true;

        function updateEditCoeff() {
            const formatSelects = subModal.querySelectorAll('.edit-format-select');
            const formats = Array.from(formatSelects).map(sel => sel.value);
            let total = 0;
            for (const f of formats) {
                total += FORMAT_COEFFICIENTS[f] || 0;
            }
            subModal.querySelector('#editCoeffDisplay').textContent = total.toFixed(2);
            return total;
        }

        subModal.querySelector('#addEditFormatBtn').addEventListener('click', () => {
            const container = subModal.querySelector('#editFormatsContainer');
            const idx = container.children.length;
            const row = document.createElement('div');
            row.className = 'flex items-center space-x-2';
            row.innerHTML = `
                <select class="edit-format-select w-full border rounded px-2 py-1 text-sm" data-index="${idx}">
                    ${Object.keys(FORMAT_COEFFICIENTS).map(f => `<option value="${f}">${f} (${FORMAT_COEFFICIENTS[f].toFixed(2)})</option>`).join('')}
                </select>
                <button class="remove-format-btn text-red-500 hover:text-red-700 text-xs px-1">✕</button>
            `;
            container.appendChild(row);
            row.querySelector('.remove-format-btn').addEventListener('click', function() {
                this.closest('.flex').remove();
                updateEditCoeff();
            });
            row.querySelector('.edit-format-select').addEventListener('change', updateEditCoeff);
            updateEditCoeff();
        });

        subModal.querySelectorAll('.remove-format-btn').forEach(btn => {
            btn.addEventListener('click', function() {
                this.closest('.flex').remove();
                updateEditCoeff();
            });
        });

        subModal.querySelectorAll('.edit-format-select').forEach(sel => {
            sel.addEventListener('change', updateEditCoeff);
        });

        subModal.querySelector('#editSaveBtn').addEventListener('click', () => {
            const designation = subModal.querySelector('#editDesignation').value.trim();
            const name = subModal.querySelector('#editName').value.trim();
            const formatSelects = subModal.querySelectorAll('.edit-format-select');
            const formats = Array.from(formatSelects).map(sel => sel.value);
            const newMonth = parseInt(subModal.querySelector('#editMonthSelect').value);
            const changeCard = subModal.querySelector('#editChangeCard')?.value.trim() || '';
            const totalCoeff = updateEditCoeff();

            const sheets = formats.map(f => ({ format: f, count: 1 }));
            if (designation || name) {
                sheets[0] = { ...sheets[0], designation, name };
            }

            const detailsObj = { sheets };
            if (changeCard) detailsObj.changeCard = changeCard;

            dialogEntries[index] = {
                ...dialogEntries[index],
                details: detailsObj,
                quantity: totalCoeff,
                month: newMonth,
                type: modal.querySelector('#dialogTypeSelect').value
            };

            subModal.remove();
            renderEntries();
        });

        subModal.querySelector('#editCancelBtn').addEventListener('click', () => subModal.remove());
    }

    modal.querySelector('#dialogTypeSelect').addEventListener('change', function() {
        const field = modal.querySelector('#changeCardField');
        field.style.display = this.value === 'change' ? 'block' : 'none';
        currentType = this.value;
    });

    // Смена проекта (только в режиме добавления)
    if (!isEditMode) {
        modal.querySelector('#dialogProjectSelect').addEventListener('change', async function() {
            await autoSaveCurrentState();
            const newProjId = parseInt(this.value);
            dialogEntries = await loadEntriesFromDb(db, newProjId, null, year, finalEmployeeId);
            renderEntries();
        });
    }

    modal.querySelector('#addDrawingBtn').addEventListener('click', async () => {
        const designation = modal.querySelector('#dialogDesignation').value.trim();
        const name = modal.querySelector('#dialogName').value.trim();
        const month = parseInt(modal.querySelector('#dialogMonthSelect').value);
        const type = modal.querySelector('#dialogTypeSelect').value;
        const changeCard = modal.querySelector('#dialogChangeCard').value.trim();
        
        const formatSelects = modal.querySelectorAll('#dialogFormatSelect, .additional-format-select');
        const formats = Array.from(formatSelects).map(sel => sel.value);
        const totalCoeff = formats.reduce((sum, f) => sum + (FORMAT_COEFFICIENTS[f] || 0), 0);

        if (totalCoeff <= 0) {
            await showAlert('Добавьте хотя бы один формат', 'warn');
            return;
        }

        const sheets = formats.map(f => ({ format: f, count: 1 }));
        if (designation || name) {
            sheets[0] = { ...sheets[0], designation, name };
        }

        const detailsObj = { sheets };
        if (changeCard && type === 'change') detailsObj.changeCard = changeCard;

        let projId = isEditMode ? projectId : parseInt(modal.querySelector('#dialogProjectSelect').value);

        dialogEntries.push({
            type: type,
            project_id: projId,
            month: month,
            year: year,
            quantity: totalCoeff,
            details: detailsObj,
            _source: 'new'
        });

        renderEntries();
        modal.querySelector('#dialogDesignation').value = '';
        modal.querySelector('#dialogName').value = '';
        modal.querySelector('#additionalFormatsContainer').innerHTML = '';
        if (type === 'change') modal.querySelector('#dialogChangeCard').value = '';
    });

    modal.querySelector('#dialogAddFormatBtn').addEventListener('click', () => {
        const container = modal.querySelector('#additionalFormatsContainer');
        const select = document.createElement('select');
        select.className = 'additional-format-select w-full border rounded px-2 py-1 text-sm';
        select.innerHTML = Object.keys(FORMAT_COEFFICIENTS).map(f => `<option value="${f}">${f} (${FORMAT_COEFFICIENTS[f].toFixed(2)})</option>`).join('');
        
        const removeBtn = document.createElement('button');
        removeBtn.className = 'text-red-500 hover:text-red-700 text-xs ml-1';
        removeBtn.textContent = '✕';
        removeBtn.addEventListener('click', () => {
            wrapper.remove();
        });

        const wrapper = document.createElement('div');
        wrapper.className = 'flex items-center space-x-1';
        wrapper.appendChild(select);
        wrapper.appendChild(removeBtn);
        container.appendChild(wrapper);
    });

    modal.querySelector('#addManualBtn').addEventListener('click', async () => {
        const coeff = parseFloat(modal.querySelector('#dialogManualCoeff').value);
        const month = parseInt(modal.querySelector('#dialogMonthSelect').value);
        const type = modal.querySelector('#dialogTypeSelect').value;
        const changeCard = modal.querySelector('#dialogChangeCard').value.trim();

        if (isNaN(coeff) || coeff <= 0) {
            await showAlert('Введите положительное число', 'warn');
            return;
        }

        let projId = isEditMode ? projectId : parseInt(modal.querySelector('#dialogProjectSelect').value);

        const detailsObj = { sheets: [] };
        if (changeCard && type === 'change') detailsObj.changeCard = changeCard;

        dialogEntries.push({
            type: type,
            project_id: projId,
            month: month,
            year: year,
            quantity: coeff,
            details: detailsObj,
            _source: 'new'
        });

        renderEntries();
        modal.querySelector('#dialogManualCoeff').value = '';
        if (type === 'change') modal.querySelector('#dialogChangeCard').value = '';
    });

    // ===== ГЛАВНОЕ ИСПРАВЛЕНИЕ: СОХРАНЕНИЕ С ДИАГНОСТИКОЙ =====
    modal.querySelector('#dialogSaveBtn').addEventListener('click', async () => {
        console.log('\n========== [SAVE] НАЧАЛО СОХРАНЕНИЯ ==========');
        
        const db = await getDb();
        if (!db) return;

        try {
            const saveProjId = isEditMode ? projectId : parseInt(modal.querySelector('#dialogProjectSelect').value);
            console.log('[SAVE] project_id:', saveProjId, 'employee_id:', finalEmployeeId, 'year:', year);
            console.log('[SAVE] dialogEntries:', dialogEntries.length);
            dialogEntries.forEach((e, i) => {
                console.log(`  [${i}] type:${e.type}, month:${e.month}, quantity:${e.quantity}`);
            });

            if (isEditMode) {
                // РЕЖИМ РЕДАКТИРОВАНИЯ (открыли через ячейку)
                console.log('[SAVE] Режим редактирования месяца', month);
                
                // Удаляем записи текущего сотрудника за ЭТОТ МЕСЯЦ
                const tables = ['a1_formats', 'check_formats', 'change_formats'];
                for (const table of tables) {
                    const delStmt = db.prepare(`DELETE FROM ${table} WHERE project_id = ? AND month = ? AND year = ? AND employee_id = ?`);
                    const result = delStmt.run([projectId, month, year, finalEmployeeId]);
                    console.log(`[SAVE] Удалено из ${table}:`, result.changes || 0, 'записей');
                    delStmt.free();
                }

                // Вставляем только записи из dialogEntries
                for (const entry of dialogEntries) {
                    const tableName = getTableName(entry.type);
                    const detailsJson = entry.details ? JSON.stringify(entry.details) : null;
                    const note = entry.details?.note || '';
                    
                    const insStmt = db.prepare(`
                        INSERT INTO ${tableName} (employee_id, project_id, month, year, quantity, details, note)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                    `);
                    const insResult = insStmt.run([finalEmployeeId, projectId, entry.month, year, entry.quantity, detailsJson, note]);
                    console.log(`[SAVE] Вставлено в ${tableName}: ID=${insResult.lastInsertRowid}`);
                    insStmt.free();
                }
            } else {
                // РЕЖИМ ДОБАВЛЕНИЯ (открыли через кнопку)
                console.log('[SAVE] Режим добавления (весь год)');
                await autoSaveCurrentState();
            }

            console.log('[SAVE] Вызов saveDb()...');
            await saveDb();
            console.log('[SAVE] saveDb() завершён');
            const { refreshFromMain } = await import('../../core/db.js');
            await refreshFromMain();
            
            // Проверка после сохранения
            console.log('\n[SAVE] ПРОВЕРКА ПОСЛЕ СОХРАНЕНИЯ:');
            for (const table of ['a1_formats', 'check_formats', 'change_formats']) {
                const stmt = db.prepare(`SELECT COUNT(*) as c FROM ${table} WHERE project_id = ? AND employee_id = ?`);
                stmt.bind([saveProjId, finalEmployeeId]);
                let c = 0;
                if (stmt.step()) {
                    const row = stmt.getAsObject();
                    c = row.c || 0;
                }
                stmt.free();
                console.log(`  ${table}: ${c} записей`);
                
                // Выводим сами записи для отладки
                if (c > 0) {
                    const listStmt = db.prepare(`SELECT id, month, quantity FROM ${table} WHERE project_id = ? AND employee_id = ?`);
                    listStmt.bind([saveProjId, finalEmployeeId]);
                    while (listStmt.step()) {
                        const r = listStmt.getAsObject();
                        console.log(`    - id:${r.id}, month:${r.month}, quantity:${r.quantity}`);
                    }
                    listStmt.free();
                }
            }
            
            try {
                lastUsedMonth = parseInt(modal.querySelector('#dialogMonthSelect').value, 10) || 0;
                localStorage.setItem('formats_last_month', String(lastUsedMonth));
            } catch (e) {}

            modal.remove();
            await applyFilters();
            await showAlert('Записи сохранены', 'success');
            
            console.log('========== [SAVE] КОНЕЦ СОХРАНЕНИЯ ==========\n');
        } catch (err) {
            console.error('[SAVE ERROR]', err);
            await showAlert('Ошибка сохранения: ' + err.message, 'error');
        }
    });

    modal.querySelector('#dialogCancelBtn').addEventListener('click', () => modal.remove());

    renderEntries();
}