// src/modules/projects/index.js
// Точка входа модуля «Проекты»
import { showAlert } from '../../ui/modal.js';
import { state, loadList, renderListUI } from './list.js';
import { openProjectCard } from './card.js';
import { showAddProjectDialog } from './dialogs.js';
import { getDb, clearDbCache } from '../../core/db.js'; // <-- ДОБАВЛЕНО

export { loadList, openProjectCard, showAddProjectDialog };

export async function loadProjectsTab() {
  console.log('[Projects] Загрузка вкладки...');
  await renderListUI();

  const container = document.getElementById('projectsContent');
  if (!container) return;

  // Обработчики вкладок
  container.querySelectorAll('.tab-btn-project').forEach(btn => {
    btn.addEventListener('click', function() {
      const tab = this.dataset.tab;
      state.currentTab = tab;
      container.querySelectorAll('.tab-btn-project').forEach(b => {
        b.classList.remove('text-blue-600', 'border-blue-600');
        b.classList.add('text-gray-500', 'border-transparent');
      });
      this.classList.add('text-blue-600', 'border-blue-600');
      this.classList.remove('text-gray-500', 'border-transparent');
      state.currentPage = 0;
      loadList();
    });
  });

  // Кнопка добавления
  const addBtn = container.querySelector('#addProjectBtn');
  if (addBtn) addBtn.addEventListener('click', showAddProjectDialog);

  // Кнопка обновления (ДОБАВЛЕНО)
  const refreshBtn = container.querySelector('#refreshProjectsBtn');
  if (refreshBtn) refreshBtn.addEventListener('click', async () => {
    clearDbCache(); // Сбрасываем кэш, чтобы подтянуть свежие данные из main
    state.currentPage = 0;
    await loadList(); // Перезагружаем список
  });

  // Подвкладки архива
  const archMyBtn = container.querySelector('#archMyBtn');
  const archDeptBtn = container.querySelector('#archDeptBtn');
  if (archMyBtn) archMyBtn.addEventListener('click', () => {
    state.archiveTab = 'my';
    state.currentPage = 0;
    loadList();
  });
  if (archDeptBtn) archDeptBtn.addEventListener('click', () => {
    state.archiveTab = 'dept';
    state.currentPage = 0;
    loadList();
  });

  // Поиск и фильтры
  const searchBtn = container.querySelector('#projectSearchBtn');
  const searchInput = container.querySelector('#projectSearchInput');
  const activityFilter = container.querySelector('#activityFilter');
  const projectTypeFilter = container.querySelector('#projectTypeFilter');
  const resetBtn = container.querySelector('#projectResetFiltersBtn');

  if (searchBtn) {
    searchBtn.addEventListener('click', () => {
      state.projectSearchQuery = searchInput ? searchInput.value.trim() : '';
      state.activityFilter = activityFilter ? activityFilter.value : 'all';
      state.projectTypeFilter = projectTypeFilter ? projectTypeFilter.value : 'all';
      state.currentPage = 0;
      loadList();
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      if (searchInput) searchInput.value = '';
      if (activityFilter) activityFilter.value = 'all';
      if (projectTypeFilter) projectTypeFilter.value = 'all';
      state.projectSearchQuery = '';
      state.activityFilter = 'all';
      state.projectTypeFilter = 'all';
      state.currentPage = 0;
      loadList();
    });
  }

  if (searchInput) {
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        state.projectSearchQuery = e.target.value.trim();
        state.activityFilter = activityFilter ? activityFilter.value : 'all';
        state.projectTypeFilter = projectTypeFilter ? projectTypeFilter.value : 'all';
        state.currentPage = 0;
        loadList();
      }
    });
  }

  // При смене activityFilter — скрываем/показываем projectTypeFilter
  if (activityFilter) {
    activityFilter.addEventListener('change', () => {
      const wrap = container.querySelector('#projectTypeFilterWrap');
      if (wrap) wrap.style.display = activityFilter.value === 'other' ? 'none' : 'block';
    });
  }

  // Пагинация
  const prevBtn = container.querySelector('#prevPageBtn');
  const nextBtn = container.querySelector('#nextPageBtn');
  if (prevBtn) prevBtn.addEventListener('click', () => {
    if (state.currentPage > 0) {
      state.currentPage--;
      loadList();
    }
  });
  if (nextBtn) nextBtn.addEventListener('click', () => {
    if (state.currentPage < state.totalProjectPages - 1) {
      state.currentPage++;
      loadList();
    }
  });

  // Первый рендер
  await loadList();
}