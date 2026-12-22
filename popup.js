// Арабус Chrome Extension — Popup Logic

document.addEventListener('DOMContentLoaded', () => {
  // === DOM Elements ===
  const searchInput = document.getElementById('searchInput');
  const clearBtn = document.getElementById('clearBtn');
  const homeBtn = document.getElementById('homeBtn');
  const homeView = document.getElementById('homeView');
  const resultsView = document.getElementById('resultsView');
  const wordView = document.getElementById('wordView');
  const resultsList = document.getElementById('resultsList');
  const resultsInfo = document.getElementById('resultsInfo');
  const wordDetailCard = document.getElementById('wordDetailCard');
  const relatedSection = document.getElementById('relatedSection');
  const relatedList = document.getElementById('relatedList');
  const loadingOverlay = document.getElementById('loadingOverlay');
  const errorToast = document.getElementById('errorToast');
  const errorMessage = document.getElementById('errorMessage');
  const historySection = document.getElementById('historySection');
  const historyList = document.getElementById('historyList');
  const homeHero = document.getElementById('homeHero');

  let searchHistory = [];
  let debounceTimer = null;
  let currentView = 'home';
  let searchSeq = 0;

  // === Init ===
  loadHistory();
  searchInput.focus();

  // === Event Listeners ===
  searchInput.addEventListener('input', (e) => {
    const val = e.target.value.trim();
    clearBtn.classList.toggle('visible', val.length > 0);
    
    // Debounced search
    clearTimeout(debounceTimer);
    if (val.length >= 1) {
      debounceTimer = setTimeout(() => performSearch(val), 400);
    } else {
      showView('home');
    }
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const val = searchInput.value.trim();
      if (val.length >= 1) {
        clearTimeout(debounceTimer);
        performSearch(val, true);
      }
    }
  });

  clearBtn.addEventListener('click', () => {
    searchInput.value = '';
    clearBtn.classList.remove('visible');
    searchInput.focus();
    showView('home');
  });

  homeBtn.addEventListener('click', () => {
    searchInput.value = '';
    clearBtn.classList.remove('visible');
    showView('home');
    searchInput.focus();
  });

  // === View Management ===
  function showView(view) {
    if (view === currentView) return; // повторная анимация при каждом вводе даёт дёрганье
    currentView = view;
    homeView.style.display = view === 'home' ? 'block' : 'none';
    resultsView.style.display = view === 'results' ? 'block' : 'none';
    wordView.style.display = view === 'word' ? 'block' : 'none';

    homeHero.style.display = view === 'home' ? 'block' : 'none';

    // Re-trigger animation
    const activeView = document.querySelector('.view[style*="display: block"], .view:not([style*="display: none"])');
    if (activeView) {
      activeView.style.animation = 'none';
      activeView.offsetHeight; // force reflow
      activeView.style.animation = '';
    }
  }

  function showLoading(show) {
    loadingOverlay.style.display = show ? 'flex' : 'none';
  }

  function showError(msg) {
    errorMessage.textContent = msg;
    errorToast.style.display = 'flex';
    setTimeout(() => errorToast.classList.add('show'), 10);
    setTimeout(() => {
      errorToast.classList.remove('show');
      setTimeout(() => errorToast.style.display = 'none', 300);
    }, 3000);
  }

  // === Search ===
  // save=true — только для осознанного поиска (Enter, история), чтобы в историю не попадали «к», «кн», «кни»
  async function performSearch(word, save = false) {
    const seq = ++searchSeq;
    // Скелетоны только при первом показе списка; при наборе текста старый список остаётся до ответа
    if (currentView !== 'results' || !resultsList.children.length) {
      resultsList.innerHTML = createSkeletonCards(5);
    }
    showView('results');

    try {
      const response = await sendMessage({ action: 'searchArabus', word: word });
      if (seq !== searchSeq) return; // пришёл ответ на устаревший запрос

      if (response.success) {
        displayResults(response.data);
        if (save) addToHistory(word);
      } else {
        showError(response.error || 'Ошибка поиска');
        resultsList.innerHTML = createNoResults(word);
      }
    } catch (error) {
      if (seq !== searchSeq) return;
      showError(error.message || 'Не удалось выполнить поиск. Проверьте интернет.');
      resultsList.innerHTML = createNoResults(word);
    }
  }

  // === Display Results ===
  function displayResults(data) {
    const { query, count, results } = data;
    
    resultsInfo.innerHTML = `Поиск слова "<strong>${escapeHtml(query)}</strong>" в базе. Найдено результатов: <strong>${count}</strong>` +
      (data.offline ? '<br><em>Нет сети — показан сохранённый результат</em>' : '');
    
    if (results.length === 0) {
      resultsList.innerHTML = createNoResults(query);
      return;
    }

    resultsList.innerHTML = '';
    
    results.forEach((result, index) => {
      const card = createResultCard(result, index);
      resultsList.appendChild(card);
    });
  }

  function createResultCard(result, index) {
    const card = document.createElement('div');
    card.className = 'result-card';
    card.style.animationDelay = `${Math.min(index, 10) * 0.05}s`;
    card.innerHTML = `
      <div class="card-arabic">${escapeHtml(result.ar)}</div>
      ${result.other ? `<div class="card-form">${formatTranslation(result.other)}</div>` : ''}
      <div class="card-translation">${formatTranslation(result.meaning)}</div>
      <div class="card-arrow">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="9,18 15,12 9,6"/>
        </svg>
      </div>
    `;
    card.addEventListener('click', () => {
      const query = searchInput.value.trim();
      if (query) addToHistory(query);
      loadWordDetail(result);
    });
    return card;
  }

  function renderWordCard(word) {
    wordDetailCard.innerHTML = `
      <div class="detail-arabic">${escapeHtml(word.ar)}</div>
      ${word.other ? `<div class="detail-form">${formatTranslation(word.other)}</div>` : ''}
      <div class="detail-translation">${formatTranslation(word.meaning)}</div>
      <a class="detail-link" href="${escapeHtml(word.url)}" target="_blank">Открыть на arabus.me →</a>
    `;
  }

  // === Word Detail ===
  async function loadWordDetail(preview) {
    showView('word');
    renderWordCard(preview);
    relatedSection.style.display = 'none';
    window.scrollTo(0, 0);

    try {
      const response = await sendMessage({ action: 'getWordDetail', url: preview.url, id: preview.id, source: preview.source });
      if (response.success && response.data) {
        if (response.data.word && response.data.word.ar) renderWordCard(response.data.word);
        displayRelated(response.data.related || []);
      }
    } catch (error) {
      // Keep the preview data
    }
  }

  function displayRelated(related) {
    if (related.length === 0) return;
    relatedSection.style.display = 'block';
    relatedList.innerHTML = '';
    related.forEach((word, index) => relatedList.appendChild(createResultCard(word, index)));
  }

  function sendMessage(message) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(response);
      });
    });
  }

  // === Format Translation ===
  function formatTranslation(text) {
    if (!text) return '';
    
    // Highlight Arabic text within Russian translation
    return escapeHtml(text).replace(
      /([\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF][\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF\s\u064B-\u0652]*)/g,
      '<span class="arabic-inline">$1</span>'
    );
  }

  // === Skeleton Cards ===
  function createSkeletonCards(count) {
    let html = '';
    for (let i = 0; i < count; i++) {
      html += `
        <div class="skeleton-card">
          <div class="skeleton-line arabic"></div>
          <div class="skeleton-line short"></div>
          <div class="skeleton-line full"></div>
        </div>
      `;
    }
    return html;
  }

  // === No Results ===
  function createNoResults(query) {
    return `
      <div class="no-results">
        <div class="no-results-icon">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="11" cy="11" r="8"/>
            <line x1="21" y1="21" x2="16.65" y2="16.65"/>
            <line x1="8" y1="11" x2="14" y2="11"/>
          </svg>
        </div>
        <h3>Ничего не найдено</h3>
        <p>По запросу "${escapeHtml(query)}" результатов нет.<br>Попробуйте другое слово.</p>
      </div>
    `;
  }

  // === History ===
  function loadHistory() {
    chrome.storage.local.get(['searchHistory'], (result) => {
      searchHistory = result.searchHistory || [];
      renderHistory();
    });
  }

  function addToHistory(word) {
    // Remove if already exists
    searchHistory = searchHistory.filter(w => w !== word);
    // Add to front
    searchHistory.unshift(word);
    // Keep only last 20
    searchHistory = searchHistory.slice(0, 20);
    // Save
    chrome.storage.local.set({ searchHistory: searchHistory });
    renderHistory();
  }

  function removeFromHistory(word) {
    searchHistory = searchHistory.filter(w => w !== word);
    chrome.storage.local.set({ searchHistory: searchHistory });
    renderHistory();
  }

  function renderHistory() {
    if (searchHistory.length === 0) {
      historySection.style.display = 'none';
      return;
    }

    historySection.style.display = 'block';
    historyList.innerHTML = '';

    searchHistory.slice(0, 10).forEach(word => {
      const chip = document.createElement('div');
      chip.className = 'history-chip';
      chip.innerHTML = `
        <span>${escapeHtml(word)}</span>
        <span class="chip-remove" title="Удалить">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="18" y1="6" x2="6" y2="18"/>
            <line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </span>
      `;

      chip.querySelector('span:first-child').addEventListener('click', (e) => {
        e.stopPropagation();
        searchInput.value = word;
        clearBtn.classList.add('visible');
        performSearch(word, true);
      });

      chip.querySelector('.chip-remove').addEventListener('click', (e) => {
        e.stopPropagation();
        removeFromHistory(word);
      });

      historyList.appendChild(chip);
    });
  }

  // === Utils ===
  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }
});
