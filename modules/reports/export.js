// src/modules/reports/export.js
// Экспорт отчётов в Excel и PDF
import { showAlert } from '../../ui/modal.js';
import { MONTH_NAMES } from '../../core/constants.js';

// Экранирование HTML для безопасной вставки в PDF
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Вспомогательная функция для получения значения ячейки
function cellValueFn(p, key) {
  switch (key) {
    case 'workshop': return escapeHtml(p.workshop) || '—';
    case 'name': return escapeHtml(p.name) || '—';
    case 'request': return escapeHtml(p.request) || '—';
    case 'worktype': return escapeHtml(p.worktype) || '—';
    case 'status': {
      let status = p.status;
      if (!status) {
        if (p.is_archived) status = 'Сдан';
        else if (p.hours > 0 || (p.fmt.a1 + p.fmt.check + p.fmt.change) > 0) status = 'В работе';
        else status = 'В плане';
      }
      return status;
    }
    case 'due': return p.due || (p.archived_at || '—');
    case 'code': return p.code || '—';
    case 'designers': return p.designers.length ? escapeHtml(p.designers.join(', ')) : '—';
    case 'formats': {
      const t = p.fmt.a1 + p.fmt.check + p.fmt.change;
      if (!t) return '—';
      return 'А1: ' + p.fmt.a1.toFixed(1) + '; пров.: ' + p.fmt.check.toFixed(1) + '; изм.: ' + p.fmt.change.toFixed(1);
    }
    case 'hours': return p.hours ? p.hours.toFixed(1) + ' ч' : '—';
    case 'productivity': {
      const tt = p.fmt.a1 + p.fmt.check + p.fmt.change;
      if (!tt || !p.hours) return '—';
      return (p.hours / tt).toFixed(1) + ' ч/ф';
    }
    default: return '—';
  }
}

function matrixAoa(r) {
  const aoa = [['Показатель'].concat(r.projects.map(function (p) { return p.name + (p.code ? ' (' + p.code + ')' : ''); }))];
  const REPORT_ROWS = [
    { key: 'workshop',     label: 'Цех' },
    { key: 'name',         label: 'Наименование работы' },
    { key: 'request',      label: '№ заявки/ГИП' },
    { key: 'worktype',     label: 'Вид работы' },
    { key: 'status',       label: 'Статус работы' },
    { key: 'due',          label: 'Дата сдачи' },
    { key: 'code',         label: '№ проекта' },
    { key: 'designers',    label: 'ФИО проектировщика' },
    { key: 'formats',      label: 'Форматы' },
    { key: 'hours',        label: 'Закрытое время на проект' },
    { key: 'productivity', label: 'Производительность' }
  ];

  REPORT_ROWS.forEach(function (row) {
    aoa.push([row.label].concat(r.projects.map(function (p) { return cellValueFn(p, row.key); })));
  });
  return aoa;
}

export async function exportExcel(r) {
  if (!r) { await showAlert('Нет данных для экспорта', 'warn'); return; }
  const aoa = matrixAoa(r);
  aoa.push([]);
  aoa.push(['Период', MONTH_NAMES[r.month - 1] + ' ' + r.year]);
  aoa.push(['Часов учтено', r.totalHours.toFixed(1)]);
  aoa.push(['Норма', r.norm.toFixed(0)]);
  aoa.push(['Выполнение', r.progress + '%']);
  try {
    const res = await window.api.exportExcel(
      aoa,
      'Отчет_' + r.year + '-' + String(r.month).padStart(2, '0') + '.xlsx'
    );
    if (res && res.success) await showAlert('Файл сохранён: ' + res.filePath, 'success');
    else if (res && res.message && res.message !== 'Отменено') await showAlert('Ошибка Excel: ' + res.message, 'error');
  } catch (e) {
    await showAlert('Ошибка Excel: ' + e.message, 'error');
  }
}

export async function exportPdf(r) {
  if (!r) { await showAlert('Нет данных для экспорта', 'warn'); return; }
  
  let head = '<tr><th>Показатель</th>';
  r.projects.forEach(function (p) {
    head += '<th>' + escapeHtml(p.name + (p.code ? ' (' + p.code + ')' : '')) + '</th>';
  });
  head += '</tr>';

  const REPORT_ROWS = [
    { key: 'workshop',     label: 'Цех' },
    { key: 'name',         label: 'Наименование работы' },
    { key: 'request',      label: '№ заявки/ГИП' },
    { key: 'worktype',     label: 'Вид работы' },
    { key: 'status',       label: 'Статус работы' },
    { key: 'due',          label: 'Дата сдачи' },
    { key: 'code',         label: '№ проекта' },
    { key: 'designers',    label: 'ФИО проектировщика' },
    { key: 'formats',      label: 'Форматы' },
    { key: 'hours',        label: 'Закрытое время на проект' },
    { key: 'productivity', label: 'Производительность' }
  ];

  let body = '';
  REPORT_ROWS.forEach(function (row) {
    body += '<tr><td><b>' + row.label + '</b></td>';
    r.projects.forEach(function (p) {
      body += '<td>' + cellValueFn(p, row.key) + '</td>';
    });
    body += '</tr>';
  });

  const html = '<h2>Отчёт за ' + MONTH_NAMES[r.month - 1] + ' ' + r.year + ' (' + (r.mode === 'self' ? 'личный' : 'по отделу') + ')</h2>' +
    '<p>Часов учтено: ' + r.totalHours.toFixed(1) + ' · Норма: ' + r.norm.toFixed(0) + ' · Выполнение: ' + r.progress + '%</p>' +
    '<table border="1" cellpadding="5" cellspacing="0" style="border-collapse: collapse; width: 100%; font-size: 12px;">' +
    '<thead>' + head + '</thead>' +
    '<tbody>' + body + '</tbody>' +
    '</table>';

  try {
    const res = await window.api.exportPdf(html);
    if (res && res.success) await showAlert('PDF сохранён: ' + res.filePath, 'success');
    else if (res && res.message && res.message !== 'Отменено') await showAlert('Ошибка PDF: ' + res.message, 'error');
  } catch (e) {
    await showAlert('PDF не настроен: ' + e.message, 'error');
  }
}