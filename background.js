// Background service worker for Arabus Chrome Extension
// Service worker не имеет DOMParser, поэтому HTML arabus.me разбирается регулярками.

const BASE_URL = 'https://arabus.me';
const CACHE_KEY = 'lookupCache';
const CACHE_LIMIT = 500;

// Create context menu on install
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'arabus-lookup',
    title: 'Найти в Арабус: "%s"',
    contexts: ['selection']
  });
});

// Handle context menu click
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'arabus-lookup' || !tab || !info.selectionText) return;
  const word = info.selectionText.trim();
  if (word) showModalInTab(tab.id, word);
});

// Вкладки, открытые до установки расширения, не содержат content script — внедряем его сами
async function showModalInTab(tabId, word) {
  const message = { action: 'lookupWord', word };
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch (e) {
    try {
      await chrome.scripting.insertCSS({ target: { tabId }, files: ['content.css'] });
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      await chrome.tabs.sendMessage(tabId, message);
    } catch (err) {
      // Страницы chrome://, Web Store и т.п. недоступны для расширений
      console.warn('Arabus: не удалось показать окно на этой странице', err);
    }
  }
}

// Handle messages from popup and content script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'searchArabus') {
    // Сначала офлайн-словарь из приложения Арабус на ПК, при его отсутствии — arabus.me
    nativeRequest({ action: 'search', word: request.word })
      .then(data => ({ ...data, source: 'native', results: data.results.map(markNative) }))
      .catch(() => cached(`s:${request.word.toLowerCase()}`, () => fetchArabusSearch(request.word)))
      .then(data => sendResponse({ success: true, data }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true; // Keep message channel open for async response
  }

  if (request.action === 'getWordDetail') {
    const load = request.source === 'native'
      ? nativeRequest({ action: 'detail', id: request.id })
        .then(data => ({ word: markNative(data.word), related: data.related.map(markNative) }))
      : cached(`w:${request.url}`, () => fetchWordDetail(request.url));
    load
      .then(data => sendResponse({ success: true, data }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }
});

// === Приложение Арабус на ПК (Native Messaging) ===
// Chrome запускает программу-посредника приложения и держит её, пока открыт порт.
// Нет приложения или словарь не импортирован — запрос отклоняется, и работает запасной путь через arabus.me.
const NATIVE_HOST = 'me.arabus.dict';
const markNative = (card) => ({ ...card, source: 'native' });
const NATIVE_TIMEOUT = 4000; // первый запрос грузит словарь (~0,5 с), дальше — миллисекунды

let nativePort = null;
let nativeUnavailableUntil = 0;
let nativeSeq = 0;
const nativePending = new Map();

function getNativePort() {
  if (nativePort) return nativePort;
  nativePort = chrome.runtime.connectNative(NATIVE_HOST);
  nativePort.onMessage.addListener((msg) => {
    const pending = nativePending.get(msg.reqId);
    if (!pending) return;
    nativePending.delete(msg.reqId);
    clearTimeout(pending.timer);
    if (msg.success) pending.resolve(msg.data); else pending.reject(new Error(msg.error));
  });
  nativePort.onDisconnect.addListener(() => {
    // Посредник не установлен или завершился: 30 секунд не пытаемся снова, сразу идём на arabus.me
    if (chrome.runtime.lastError) nativeUnavailableUntil = Date.now() + 30000;
    nativePort = null;
    for (const p of nativePending.values()) { clearTimeout(p.timer); p.reject(new Error('Приложение Арабус недоступно')); }
    nativePending.clear();
  });
  return nativePort;
}

function nativeRequest(message) {
  return new Promise((resolve, reject) => {
    if (Date.now() < nativeUnavailableUntil) return reject(new Error('Приложение Арабус недоступно'));
    let port;
    try { port = getNativePort(); } catch (e) { return reject(e); }
    const reqId = ++nativeSeq;
    const timer = setTimeout(() => {
      nativePending.delete(reqId);
      reject(new Error('Приложение Арабус не ответило'));
    }, NATIVE_TIMEOUT);
    nativePending.set(reqId, { resolve, reject, timer });
    try { port.postMessage({ ...message, reqId }); } catch (e) {
      clearTimeout(timer);
      nativePending.delete(reqId);
      reject(e);
    }
  });
}

// === Cache ===
// Кэшируются только ответы на запросы пользователя: повторный поиск мгновенный и работает без сети.
async function cached(key, loader) {
  const store = (await chrome.storage.local.get(CACHE_KEY))[CACHE_KEY] || {};
  const hit = store[key];

  try {
    const data = await loader();
    store[key] = { t: Date.now(), data };
    const keys = Object.keys(store);
    if (keys.length > CACHE_LIMIT) {
      keys.sort((a, b) => store[a].t - store[b].t)
        .slice(0, keys.length - CACHE_LIMIT)
        .forEach(k => delete store[k]);
    }
    await chrome.storage.local.set({ [CACHE_KEY]: store });
    return data;
  } catch (error) {
    if (hit) return { ...hit.data, offline: true };
    throw error;
  }
}

// === Fetch ===
async function fetchHtml(url) {
  let response;
  try {
    response = await fetch(url);
  } catch (e) {
    throw new Error('Нет соединения с arabus.me');
  }
  if (!response.ok) throw new Error(`Ошибка arabus.me: ${response.status}`);
  return response.text();
}

async function fetchArabusSearch(word) {
  const html = await fetchHtml(`${BASE_URL}/search/${encodeURIComponent(word)}`);
  const results = parseWordCards(sliceBetween(html, 'id="words-list"', '</main>'));
  return { query: word, count: results.length, results };
}

async function fetchWordDetail(wordUrl) {
  const html = await fetchHtml(wordUrl);

  const singleBlock = sliceBetween(html, 'class="word_single"', 'class="same_root"');
  const word = parseWordBlock(singleBlock);
  word.url = wordUrl;

  const rootIdx = html.indexOf('class="same_root"');
  const related = rootIdx >= 0 ? parseWordCards(html.slice(rootIdx)) : [];

  return { word, related };
}

// === Parsing ===
function sliceBetween(html, startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  if (start < 0) return '';
  const end = html.indexOf(endMarker, start);
  return html.slice(start, end < 0 ? undefined : end);
}

// Карточки вида <a class="word_in_list" href="/word/ID_HASH?w=...">…</a>
function parseWordCards(html) {
  const results = [];
  const seen = new Set();
  const cardRe = /<a class="word_in_list" href="(\/word\/(\d+)_[a-f0-9]+\?w=[^"]*)">([\s\S]*?)<\/a>/g;
  let m;
  while ((m = cardRe.exec(html)) !== null) {
    const [, href, id, inner] = m;
    if (seen.has(id)) continue;
    seen.add(id);
    results.push({ id, url: BASE_URL + decodeEntities(href), ...parseWordBlock(inner) });
  }
  return results;
}

function parseWordBlock(html) {
  return {
    ar: textOf(html, /<div class="word_db"[^>]*>([\s\S]*?)<\/div>/),
    other: textOf(html, /<div class="other_db"[^>]*>([\s\S]*?)<\/div>/),
    meaning: textOf(html, /<p class="meaning_db"[^>]*>([\s\S]*?)<\/p>/)
  };
}

function textOf(html, re) {
  const m = html.match(re);
  if (!m) return '';
  return decodeEntities(m[1].replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeEntities(s) {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&amp;/g, '&');
}
