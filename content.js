// Арабус Chrome Extension — Content Script
// Handles context menu word lookup and inline modal display

(function() {
  'use strict';

  let modal = null;
  let overlay = null;

  // Listen for messages from background
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'lookupWord' && request.word) {
      showModal(request.word);
    }
  });

  // === Create Modal ===
  function showModal(word) {
    // Старое окно убираем сразу, без анимации: иначе в DOM два окна с одинаковыми id
    document.querySelectorAll('#arabus-overlay, #arabus-modal').forEach(el => el.remove());
    document.removeEventListener('keydown', handleEscape);

    // Create overlay
    overlay = document.createElement('div');
    overlay.id = 'arabus-overlay';
    overlay.addEventListener('click', removeModal);
    document.body.appendChild(overlay);

    // Create modal
    modal = document.createElement('div');
    modal.id = 'arabus-modal';
    modal.innerHTML = `
      <div class="arabus-modal-header">
        <div class="arabus-modal-logo">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <rect width="24" height="24" rx="4" fill="rgba(255,255,255,0.15)"/>
            <text x="12" y="17" text-anchor="middle" fill="white" font-size="11" font-family="serif" font-weight="700">عر</text>
          </svg>
          <span>АРАБУС</span>
        </div>
        <button class="arabus-modal-close" id="arabus-close-btn" title="Закрыть">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"/>
            <line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>
      
      <div class="arabus-modal-search">
        <input type="text" id="arabus-modal-input" value="${escapeAttr(word)}" placeholder="Введите слово..." autocomplete="off" spellcheck="false">
        <button class="arabus-modal-search-btn" id="arabus-search-btn">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="8"/>
            <line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
        </button>
      </div>
      
      <div class="arabus-modal-content" id="arabus-modal-content">
        <div class="arabus-loading">
          <div class="arabus-loader-ring"></div>
          <span>Поиск...</span>
        </div>
      </div>
      
      <div class="arabus-modal-footer">
        <a href="https://arabus.me/search/${encodeURIComponent(word)}" target="_blank" class="arabus-open-site">
          Открыть на arabus.me →
        </a>
      </div>
    `;

    document.body.appendChild(modal);

    // Animate in
    requestAnimationFrame(() => {
      overlay.classList.add('arabus-visible');
      modal.classList.add('arabus-visible');
    });

    // Close button
    el('arabus-close-btn').addEventListener('click', removeModal);

    // Search from modal input
    const modalInput = el('arabus-modal-input');
    const searchBtn = el('arabus-search-btn');

    modalInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const val = modalInput.value.trim();
        if (val) searchFromModal(val);
      }
      if (e.key === 'Escape') {
        removeModal();
      }
    });

    searchBtn.addEventListener('click', () => {
      const val = modalInput.value.trim();
      if (val) searchFromModal(val);
    });

    // Prevent event propagation
    modal.addEventListener('click', (e) => e.stopPropagation());

    // Keyboard close
    document.addEventListener('keydown', handleEscape);

    // Perform search
    searchFromModal(word);
  }

  function searchFromModal(word) {
    const content = el('arabus-modal-content');
    if (!content) return;
    content.innerHTML = loadingHtml(`Поиск "${escapeHtml(word)}"...`);
    setFooterLink(`https://arabus.me/search/${encodeURIComponent(word)}`);

    chrome.runtime.sendMessage({ action: 'searchArabus', word: word }, (response) => {
      if (chrome.runtime.lastError || !content.isConnected) return;
      if (response && response.success) {
        displayModalResults(response.data);
      } else {
        content.innerHTML = noResultsHtml((response && response.error) || `Ничего не найдено по запросу "${escapeHtml(word)}"`);
      }
    });
  }

  function displayModalResults(data) {
    const content = el('arabus-modal-content');
    if (!content) return;

    if (!data.results || data.results.length === 0) {
      content.innerHTML = noResultsHtml(`По запросу "${escapeHtml(data.query)}" ничего не найдено`);
      return;
    }

    content.innerHTML =
      `<div class="arabus-results-info">Найдено: ${data.count}` +
      (data.offline ? ' <span class="arabus-offline">· нет сети, сохранённый результат</span>' : '') +
      `</div>` + data.results.map(cardHtml).join('');
    bindCards(content, data.results, () => displayModalResults(data));
  }

  function showWordDetail(word, goBack) {
    const content = el('arabus-modal-content');
    if (!content) return;
    setFooterLink(word.url);

    const render = (w, related) => {
      content.innerHTML =
        `<button class="arabus-back" id="arabus-back-btn">← Назад к результатам</button>` +
        cardHtml(w).replace('arabus-result-card', 'arabus-result-card arabus-single') +
        (related === null ? loadingHtml('Однокоренные слова...') : '') +
        (related && related.length ? `<div class="arabus-section-title">ВОЗМОЖНЫЕ ОДНОКОРЕННЫЕ СЛОВА:</div>` + related.map(cardHtml).join('') : '');
      content.querySelector('#arabus-back-btn').addEventListener('click', goBack);
      if (related && related.length) {
        const cards = [...content.querySelectorAll('.arabus-result-card:not(.arabus-single)')];
        cards.forEach((card, i) => card.addEventListener('click', () => showWordDetail(related[i], goBack)));
      }
      content.scrollTop = 0;
    };

    render(word, null);
    chrome.runtime.sendMessage({ action: 'getWordDetail', url: word.url, id: word.id, source: word.source }, (response) => {
      if (chrome.runtime.lastError || !content.isConnected) return;
      if (response && response.success) {
        const w = response.data.word && response.data.word.ar ? { ...response.data.word, url: word.url } : word;
        render(w, response.data.related || []);
      } else {
        render(word, []);
      }
    });
  }

  function bindCards(container, words, goBack) {
    container.querySelectorAll('.arabus-result-card').forEach((card, i) => {
      card.addEventListener('click', () => showWordDetail(words[i], goBack));
    });
  }

  function cardHtml(w) {
    return `
      <div class="arabus-result-card">
        <div class="arabus-card-arabic">${escapeHtml(w.ar)}</div>
        ${w.other ? `<div class="arabus-card-form">${formatTranslation(w.other)}</div>` : ''}
        <div class="arabus-card-translation">${formatTranslation(w.meaning)}</div>
      </div>
    `;
  }

  function loadingHtml(text) {
    return `<div class="arabus-loading"><div class="arabus-loader-ring"></div><span>${text}</span></div>`;
  }

  function noResultsHtml(text) {
    return `<div class="arabus-no-results"><p>${text}</p></div>`;
  }

  function setFooterLink(url) {
    const footerLink = modal && modal.querySelector('.arabus-open-site');
    if (footerLink) footerLink.href = url;
  }

  // Элемент текущего окна по id (не document.getElementById — ищем только внутри своего окна)
  function el(id) {
    return modal ? modal.querySelector('#' + id) : null;
  }

  // === Remove Modal ===
  function removeModal() {
    // Удаляем именно закрываемые элементы: к моменту срабатывания таймера
    // showModal() уже мог положить в overlay/modal новое окно
    const closingOverlay = overlay;
    const closingModal = modal;
    overlay = null;
    modal = null;

    if (closingOverlay) closingOverlay.classList.remove('arabus-visible');
    if (closingModal) closingModal.classList.remove('arabus-visible');

    setTimeout(() => {
      if (closingOverlay) closingOverlay.remove();
      if (closingModal) closingModal.remove();
    }, 300);

    document.removeEventListener('keydown', handleEscape);
  }

  function handleEscape(e) {
    if (e.key === 'Escape') {
      removeModal();
    }
  }

  function formatTranslation(text) {
    if (!text) return '';
    return escapeHtml(text).replace(
      /([\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF][\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF\s\u064B-\u0652]*)/g,
      '<span class="arabus-arabic-inline">$1</span>'
    );
  }

  // === Utils ===
  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  function escapeAttr(text) {
    return text.replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
})();
