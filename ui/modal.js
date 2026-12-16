// src/ui/modal.js
// Кастомные модальные окна (alert, confirm, prompt, toast)

export function showToast(message, type = 'info', duration = 2500) {
  const old = document.getElementById('appToast');
  if (old) old.remove();

  const colors = {
    info:    'bg-blue-500',
    success: 'bg-green-500',
    warn:    'bg-yellow-500',
    error:   'bg-red-500'
  };
  const icons = {
    info:    'ℹ️',
    success: '✅',
    warn:    '⚠️',
    error:   '❌'
  };

  const toast = document.createElement('div');
  toast.id = 'appToast';
  toast.className = `fixed top-4 right-4 z-[99999] ${colors[type] || colors.info} text-white px-4 py-3 rounded-lg shadow-lg flex items-center space-x-2 transition-opacity duration-300`;
  toast.style.opacity = '0';
  toast.innerHTML = `<span>${icons[type] || ''}</span><span class="text-sm font-medium">${message}</span>`;
  document.body.appendChild(toast);

  requestAnimationFrame(() => { toast.style.opacity = '1'; });

  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  }, duration);

  toast.addEventListener('click', () => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  });
}

export function showAlert(message, type = 'info') {
  return new Promise((resolve) => {
    const icons = {
      info:    'ℹ️',
      success: '✅',
      warn:    '⚠️',
      error:   '❌'
    };
    const colors = {
      info:    'text-blue-500',
      success: 'text-green-500',
      warn:    'text-yellow-500',
      error:   'text-red-500'
    };

    const content = `
      <div class="flex items-start space-x-3 mb-4">
        <span class="text-2xl ${colors[type] || colors.info}">${icons[type] || icons.info}</span>
        <p class="text-sm text-gray-700 flex-1 whitespace-pre-wrap">${message}</p>
      </div>
      <div class="flex justify-end">
        <button id="alertOkBtn" class="bg-blue-500 text-white px-4 py-2 rounded hover:bg-blue-600 text-sm">OK</button>
      </div>
    `;

    window.isModalOpen = true;
    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[99998]';
    overlay.style.opacity = '0';
    overlay.style.transition = 'opacity 0.15s';

    const modal = document.createElement('div');
    modal.className = 'bg-white rounded-lg p-6 shadow-xl max-w-md w-full mx-4';
    modal.style.transform = 'scale(0.95)';
    modal.style.transition = 'transform 0.15s';
    modal.innerHTML = content;

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    requestAnimationFrame(() => {
      overlay.style.opacity = '1';
      modal.style.transform = 'scale(1)';
    });

    const themeHandler = (e) => {};
    window.addEventListener('themeChanged', themeHandler);
    modal._themeHandler = themeHandler;

    function close() {
      window.removeEventListener('themeChanged', modal._themeHandler);
      overlay.style.opacity = '0';
      modal.style.transform = 'scale(0.95)';
      setTimeout(() => {
        overlay.remove();
        if (window.focus) window.focus();
        window.isModalOpen = false;
        resolve();
      }, 150);
    }

    modal.querySelector('#alertOkBtn').addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

    function onKey(e) {
      if (e.key === 'Escape' || e.key === 'Enter') {
        document.removeEventListener('keydown', onKey);
        close();
      }
    }
    document.addEventListener('keydown', onKey);

    setTimeout(() => modal.querySelector('#alertOkBtn').focus(), 50);
  });
}

export function showConfirm(message, options = {}) {
  return new Promise((resolve) => {
    const {
      title = 'Подтверждение',
      confirmText = 'Да',
      cancelText = 'Отмена',
      danger = false
    } = options;

    const content = `
      <h3 class="text-lg font-bold mb-2">${title}</h3>
      <p class="text-sm text-gray-700 mb-4 whitespace-pre-wrap">${message}</p>
      <div class="flex justify-end space-x-2">
        <button id="confirmCancelBtn" class="bg-gray-300 text-gray-700 px-4 py-2 rounded hover:bg-gray-400 text-sm">${cancelText}</button>
        <button id="confirmOkBtn" class="${danger ? 'bg-red-500 hover:bg-red-600' : 'bg-blue-500 hover:bg-blue-600'} text-white px-4 py-2 rounded text-sm">${confirmText}</button>
      </div>
    `;

    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[99998]';
    overlay.style.opacity = '0';
    overlay.style.transition = 'opacity 0.15s';

    const modal = document.createElement('div');
    modal.className = 'bg-white rounded-lg p-6 shadow-xl max-w-md w-full mx-4';
    modal.style.transform = 'scale(0.95)';
    modal.style.transition = 'transform 0.15s';
    modal.innerHTML = content;

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    requestAnimationFrame(() => {
      overlay.style.opacity = '1';
      modal.style.transform = 'scale(1)';
    });

    const themeHandler = (e) => {};
    window.addEventListener('themeChanged', themeHandler);
    modal._themeHandler = themeHandler;

    function close(result) {
      window.removeEventListener('themeChanged', modal._themeHandler);
      overlay.style.opacity = '0';
      modal.style.transform = 'scale(0.95)';
      setTimeout(() => {
        overlay.remove();
        if (window.focus) window.focus();
        resolve(result);
      }, 150);
    }

    modal.querySelector('#confirmOkBtn').addEventListener('click', () => close(true));
    modal.querySelector('#confirmCancelBtn').addEventListener('click', () => close(false));
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(false); });

    function onKey(e) {
      if (e.key === 'Escape') {
        document.removeEventListener('keydown', onKey);
        close(false);
      } else if (e.key === 'Enter') {
        document.removeEventListener('keydown', onKey);
        close(true);
      }
    }
    document.addEventListener('keydown', onKey);

    setTimeout(() => modal.querySelector('#confirmOkBtn').focus(), 50);
  });
}

export function showPrompt(message, defaultValue = '', options = {}) {
  return new Promise((resolve) => {
    const {
      title = 'Ввод',
      placeholder = '',
      confirmText = 'OK',
      cancelText = 'Отмена'
    } = options;

    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[99998]';
    overlay.style.opacity = '0';
    overlay.style.transition = 'opacity 0.15s';

    const modal = document.createElement('div');
    modal.className = 'bg-white rounded-lg p-6 shadow-xl max-w-md w-full mx-4';
    modal.style.transform = 'scale(0.95)';
    modal.style.transition = 'transform 0.15s';
    modal.innerHTML = `
      <h3 class="text-lg font-bold mb-2">${title}</h3>
      <p class="text-sm text-gray-700 mb-2 whitespace-pre-wrap">${message}</p>
      <input id="promptInput" type="text" value="${defaultValue.replace(/"/g, '&quot;')}" 
             placeholder="${placeholder}"
             class="w-full border rounded px-3 py-2 text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-blue-500">
      <div class="flex justify-end space-x-2">
        <button id="promptCancelBtn" class="bg-gray-300 text-gray-700 px-4 py-2 rounded hover:bg-gray-400 text-sm">${cancelText}</button>
        <button id="promptOkBtn" class="bg-blue-500 text-white px-4 py-2 rounded hover:bg-blue-600 text-sm">${confirmText}</button>
      </div>
    `;

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    requestAnimationFrame(() => {
      overlay.style.opacity = '1';
      modal.style.transform = 'scale(1)';
    });

    const input = modal.querySelector('#promptInput');

    function close(result) {
      overlay.style.opacity = '0';
      modal.style.transform = 'scale(0.95)';
      setTimeout(() => {
        overlay.remove();
        resolve(result);
      }, 150);
    }

    modal.querySelector('#promptOkBtn').addEventListener('click', () => close(input.value));
    modal.querySelector('#promptCancelBtn').addEventListener('click', () => close(null));
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(null); });

    function onKey(e) {
      if (e.key === 'Escape') {
        document.removeEventListener('keydown', onKey);
        close(null);
      } else if (e.key === 'Enter') {
        document.removeEventListener('keydown', onKey);
        close(input.value);
      }
    }
    document.addEventListener('keydown', onKey);

    setTimeout(() => {
      input.focus();
      input.select();
    }, 50);
  });
}