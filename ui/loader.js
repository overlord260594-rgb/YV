// src/ui/loader.js
let loaderTimeout = null;

export function showLoader(message = 'Загрузка...') {
  // ---- Пропускаем показ лоадера, если установлен флаг ----
  if (window._noLoader === true) {
    console.log('[Loader] Пропускаем показ (фоновый режим)');
    return;
  }

  let overlay = document.getElementById('globalLoader');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'globalLoader';
    overlay.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[99999]';
    overlay.style.display = 'none';
    overlay.innerHTML = `
      <div class="bg-white rounded-lg p-6 flex flex-col items-center shadow-xl max-w-sm w-full">
        <div class="loader-spinner border-4 border-blue-500 border-t-transparent rounded-full w-12 h-12 animate-spin mb-4"></div>
        <p id="loaderMessage" class="text-gray-700 text-center">Загрузка...</p>
      </div>
    `;
    if (!document.getElementById('loaderStyles')) {
      const style = document.createElement('style');
      style.id = 'loaderStyles';
      style.textContent = `
        .loader-spinner { animation: spin 0.8s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }
      `;
      document.head.appendChild(style);
    }
    document.body.appendChild(overlay);
  }
  const msg = overlay.querySelector('#loaderMessage');
  if (msg) msg.textContent = message;
  overlay.style.display = 'flex';
  if (loaderTimeout) {
    clearTimeout(loaderTimeout);
    loaderTimeout = null;
  }
}

export function hideLoader() {
  // Если лоадер не показывался из-за флага, ничего не делаем
  if (window._noLoader === true) return;
  
  const overlay = document.getElementById('globalLoader');
  if (overlay) {
    if (loaderTimeout) clearTimeout(loaderTimeout);
    loaderTimeout = setTimeout(() => {
      overlay.style.display = 'none';
      loaderTimeout = null;
    }, 200);
  }
}