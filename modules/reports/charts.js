// src/modules/reports/charts.js
// Графики для отчётов

let chartTime = null;
let chartFormats = null;

function getChart() {
  return window.Chart || null;
}

export function renderCharts(r) {
  const Chart = getChart();
  if (!Chart) return;
  const withData = r.projects.filter(function (p) { return p.hours > 0; });
  try {
    if (chartTime) chartTime.destroy();
    chartTime = new Chart(document.getElementById('chartTime'), {
      type: 'pie',
      data: { labels: withData.map(function (p) { return p.name; }), datasets: [{ data: withData.map(function (p) { return +p.hours.toFixed(1); }) }] },
      options: { plugins: { title: { display: true, text: 'Распределение времени по проектам' } } }
    });
    const f = r.fmtTotals || { a1: 0, check: 0, change: 0 };
    const valA1 = isNaN(f.a1) ? 0 : Number(f.a1);
    const valCheck = isNaN(f.check) ? 0 : Number(f.check);
    const valChange = isNaN(f.change) ? 0 : Number(f.change);

    if (chartFormats) chartFormats.destroy();
    chartFormats = new Chart(document.getElementById('chartFormats'), {
      type: 'bar',
      data: { 
        labels: ['Разработано (А1)', 'Проверено', 'Изменения'], 
        datasets: [{ data: [valA1, valCheck, valChange] }] 
      },
      options: { 
        plugins: { 
          title: { display: true, text: 'Форматы за период' },
          tooltip: {
            callbacks: {
              label: function(context) {
                let label = context.dataset.label || '';
                if (label) label += ': ';
                // Защита от undefined в тултипе
                const val = context.parsed.y;
                if (val !== null && val !== undefined && !isNaN(val)) {
                    label += val;
                } else {
                    label += '0';
                }
                return label + ' ф.';
              }
            }
          }
        } 
      }
    });
  } catch (e) { console.warn('[Reports] графики не построены:', e.message); }
}