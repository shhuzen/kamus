// Окно-лаунчер: поиск с автодополнением, список слов, статья с однокоренными словами (как на arabus.me),
// избранное и история с выгрузкой в Anki, настройки.

const $ = (id) => document.getElementById(id);
const q = $('q');
const ghost = $('ghost');
const list = $('list');
const detail = $('detail');

let mode = 'any';
let results = [];
let selected = 0;
let suggestion = '';
let seq = 0;
let timer = null;
let current = null;      // слово, открытое в статье сейчас
let panel = null;        // 'favorites' | 'history' | 'settings' | null
let panelItems = [];
let panelSel = 0;
let capturingHotkey = false;

const AR_RUN = /([؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿][؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿\s~()«»"'.,;:!?ـ-]*)/g;
const AR_CHAR = /[؀-ۿ]/;
const bare = (s) => s.replace(/[ً-ٰٟـ]/g, '').trim();

function esc(s) {
  return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// Арабские вставки внутри русского перевода — отдельным цветом и в RTL
function rich(text) {
  return esc(text).replace(AR_RUN, (m) => {
    const t = m.replace(/[\s.,;:]+$/, '');
    const tail = m.slice(t.length);
    return `<span class="ar-in" dir="rtl">${t}</span>${tail}`;
  });
}

function grammar(w) {
  return [w.form, w.voc, w.opts].filter(Boolean).map(rich).join(' ');
}

const shortMeaning = (m) => (m || '').replace(/[؀-ۿ]+[^а-яА-ЯёЁ]*/g, ' ').replace(/\s+/g, ' ').trim() || '—';

// --- Поиск ---
async function run() {
  const text = q.value;
  const my = ++seq;
  if (!text.trim()) {
    results = [];
    current = null;
    hideMt();
    renderList();
    showWelcome();
    setGhost('');
    return;
  }
  queueTranslate(text);
  const [res, sugg] = await Promise.all([window.arabus.search(text, mode), window.arabus.suggest(text)]);
  if (my !== seq) return; // устаревший ответ
  results = res.results;
  selected = 0;
  renderList();
  if (results.length) showEntry(results[0]); else { current = null; showEmpty(text); }
  setGhost(pickSuggestion(text, sugg));
}

function setGhost(s) {
  suggestion = s;
  const hint = $('hint');
  if (s && AR_CHAR.test(s)) {
    // Арабский нельзя «дописать» поверх поля: буквы меняют форму от соседей (س ≠ سـ) и текст идёт справа налево —
    // слои расходятся. Поэтому для арабского подсказка — отдельной плашкой рядом с полем.
    ghost.innerHTML = '';
    hint.innerHTML = `<kbd>Tab</kbd><span dir="rtl">${esc(s)}</span>`;
    hint.hidden = false;
    return;
  }
  hint.hidden = true;
  // Русский: подсказка «дописывает» введённое серым, как в PowerToys
  ghost.innerHTML = s ? `<span class="typed">${esc(q.value)}</span>${esc(s.slice(q.value.length))}` : '';
}

function pickSuggestion(text, sugg) {
  if (AR_CHAR.test(text)) return sugg.find(s => bare(s) !== bare(text)) || '';
  return sugg.find(s => s.toLowerCase().startsWith(text.toLowerCase()) && s.length > text.length) || '';
}

function itemHtml(r, i, sel) {
  return `
    <div class="item${i === sel ? ' sel' : ''}" data-i="${i}">
      <div class="item-ar" dir="rtl">${esc(r.ar)}${r.hom ? `<sup>${esc(r.hom)}</sup>` : ''}</div>
      <div class="item-ru">${esc(shortMeaning(r.meaning))}</div>
    </div>`;
}

function renderList() {
  list.innerHTML = results.map((r, i) => itemHtml(r, i, selected)).join('');
  $('footInfo').textContent = results.length ? `Найдено: ${results.length}${results.length >= 60 ? '+' : ''}` : '';
}

function select(i) {
  if (!results.length) return;
  selected = Math.max(0, Math.min(results.length - 1, i));
  list.querySelectorAll('.item').forEach((el, k) => el.classList.toggle('sel', k === selected));
  const el = list.children[selected];
  if (el) el.scrollIntoView({ block: 'nearest' });
  showEntry(results[selected]);
}

// --- Статья: слово + все однокоренные, как на arabus.me ---
async function showEntry(entry) {
  const my = seq;
  current = entry;
  const fav = await window.arabus.isFavorite(entry);
  if (my !== seq || current !== entry) return;
  detail.innerHTML = wordCard(entry, true, fav);
  const article = await window.arabus.root(entry.rootIndex);
  if (my !== seq || current !== entry || !article) return;
  const others = article.words.filter(w => w.id !== entry.id);
  detail.innerHTML = wordCard(entry, true, fav) + (others.length ? `
    <div class="root-title">Корень <span dir="rtl">${esc(article.root)}</span> · однокоренные слова</div>
    ${others.map(w => wordCard(w, false)).join('')}` : '');
  detail.scrollTop = 0;
}

function wordCard(w, main, fav) {
  const star = main
    ? `<button class="star${fav ? ' on' : ''}" id="star" title="В избранное (Ctrl+D)">${fav ? '★' : '☆'}</button>`
    : '';
  return `
    <div class="card${main ? ' main' : ''}">
      <div class="card-head">
        <span class="card-ar" dir="rtl">${esc(w.ar)}${w.hom ? `<sup>${esc(w.hom)}</sup>` : ''}</span>
        <span class="card-side">${w.tr ? `<span class="card-tr">[${esc(w.tr)}]</span>` : ''}${star}</span>
      </div>
      ${grammar(w) ? `<div class="card-gram">${grammar(w)}</div>` : ''}
      <div class="card-meaning">${rich(w.meaning) || '<i>без перевода</i>'}</div>
    </div>`;
}

async function toggleFavorite(word) {
  const w = word || current;
  if (!w) return;
  const on = await window.arabus.toggleFavorite(w);
  const star = $('star');
  if (star && (!word || word === current)) {
    star.classList.toggle('on', on);
    star.textContent = on ? '★' : '☆';
  }
  return on;
}

detail.addEventListener('click', (e) => {
  if (e.target.id === 'star') { toggleFavorite(); q.focus(); }
});

function showWelcome() {
  window.arabus.status().then(s => {
    if (!s.ready || q.value.trim()) return;
    detail.innerHTML = `
      <div class="welcome">
        <div class="welcome-title">АРАБУС</div>
        <div class="welcome-sub">Арабско-русский и русско-арабский словарь · Баранов (БАРС)</div>
        <div class="welcome-stat">${s.stats.words.toLocaleString('ru')} слов · ${s.stats.roots.toLocaleString('ru')} корней · без интернета</div>
        <div class="welcome-hint">Ищите по-арабски с огласовками или без, по корню (<span dir="rtl">كتب</span>), по словоформе из текста (<span dir="rtl">وَالكِتَابُ</span>) или по-русски.</div>
        <div class="welcome-hint">Выделите слово в любой программе и нажмите <kbd>${esc(s.hotkey || '')}</kbd> — перевод откроется сразу.</div>
      </div>`;
  });
}

function showEmpty(text) {
  detail.innerHTML = `<div class="welcome"><div class="welcome-sub">По запросу «${esc(text)}» ничего не найдено</div>
    ${mode === 'exact' ? '<div class="welcome-hint">Включён точный режим — попробуйте «часть слова» (Ctrl+E).</div>' : ''}</div>`;
}

// --- Машинный перевод (строка внизу) ---
let mtSeq = 0;
let mtTimer = null;

function hideMt() {
  clearTimeout(mtTimer);
  mtSeq++;
  $('mtBar').hidden = true;
}

// Перевод запрашиваем с задержкой: иначе каждая набранная буква уходила бы во внешний сервис
function queueTranslate(text) {
  clearTimeout(mtTimer);
  if (!text.trim()) { hideMt(); return; }
  mtTimer = setTimeout(() => requestTranslate(text), 500);
}

async function requestTranslate(text) {
  const my = ++mtSeq;
  const bar = $('mtBar');
  $('mtSrc').textContent = '…';
  $('mtText').textContent = '';
  $('mtCopy').hidden = true;
  bar.hidden = false;
  bar.classList.remove('mt-error');

  let res;
  try { res = await window.arabus.translate(text); } catch { res = { error: 'Переводчик недоступен' }; }
  if (my !== mtSeq) return; // пришёл ответ на устаревший запрос

  if (res.off) { bar.hidden = true; return; }
  if (res.error) {
    $('mtSrc').textContent = '';
    $('mtText').textContent = res.error;
    bar.classList.add('mt-error');
    $('mtCopy').hidden = true;
    return;
  }
  $('mtSrc').textContent = `переведено с помощью ${res.provider}${res.cached ? ' · сохранённый' : ''}`;
  $('mtText').textContent = res.text;
  $('mtText').dir = res.to === 'ar' ? 'rtl' : 'ltr';
  $('mtCopy').hidden = false;
}

$('mtCopy').onclick = () => {
  navigator.clipboard.writeText($('mtText').textContent);
  $('mtCopy').textContent = 'скопировано';
  setTimeout(() => ($('mtCopy').textContent = 'копировать'), 1200);
};

// --- Импорт ---
async function checkReady() {
  const s = await window.arabus.status();
  $('importView').hidden = s.ready;
  $('mainView').hidden = !s.ready || !!panel;
  if (!s.ready) showImport(s.archive);
  else if (!panel && !q.value.trim()) showWelcome();
}

function showImport(archive) {
  closePanel();
  $('importView').hidden = false;
  $('mainView').hidden = true;
  const found = $('importFound');
  found.hidden = !archive;
  if (archive) {
    found.textContent = `Взять из «Загрузок»: ${archive.split(/[\\/]/).pop()}`;
    found.onclick = () => doImport(archive);
  }
}

async function doImport(preset) {
  $('importMsg').textContent = 'Импорт…';
  const res = await window.arabus.importDictionary(preset);
  if (res.ok) {
    $('importMsg').textContent = '';
    await checkReady();
    q.focus();
    run();
  } else {
    $('importMsg').textContent = res.canceled ? '' : `Ошибка: ${res.error}`;
  }
}

$('importPick').onclick = () => doImport(null);
$('openBars').onclick = () => window.arabus.openBarsPage();

// --- Панели: избранное, история, настройки ---
async function openPanel(name) {
  panel = name;
  $('mainView').hidden = true;
  $('panelView').hidden = false;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.panel === name));
  document.querySelectorAll('.bar-btn').forEach(b => b.classList.toggle('on', b.dataset.panel === name));
  $('wordsPanel').hidden = name === 'settings';
  $('settingsPanel').hidden = name !== 'settings';
  if (name === 'settings') await renderSettings();
  else await renderWords();
}

function closePanel() {
  if (!panel) return;
  panel = null;
  $('panelView').hidden = true;
  $('mainView').hidden = false;
  document.querySelectorAll('.bar-btn').forEach(b => b.classList.remove('on'));
  q.focus();
}

async function renderWords() {
  panelItems = panel === 'history' ? await window.arabus.history() : await window.arabus.favorites();
  panelSel = Math.min(panelSel, Math.max(0, panelItems.length - 1));
  $('panelList').innerHTML = panelItems.length
    ? panelItems.map((w, i) => itemHtml(w, i, panelSel)).join('')
    : `<div class="panel-empty">${panel === 'history' ? 'История пуста' : 'Пока ничего нет — нажмите ☆ у слова или Ctrl+D'}</div>`;
  $('panelCount').textContent = panelItems.length ? `${panelItems.length} сл.` : '';
  $('clearHistory').hidden = panel !== 'history' || !panelItems.length;
  $('exportAnki').disabled = !panelItems.length;
  $('panelMsg').textContent = '';
  showPanelWord();
}

async function showPanelWord() {
  const w = panelItems[panelSel];
  if (!w) { $('panelDetail').innerHTML = ''; return; }
  const fav = panel === 'favorites' ? true : await window.arabus.isFavorite(w);
  $('panelDetail').innerHTML = wordCard(w, true, fav).replace('id="star"', 'id="panelStar"') +
    `<button class="btn link" id="findInDict">Открыть в словаре с однокоренными →</button>`;
}

function selectPanel(i) {
  if (!panelItems.length) return;
  panelSel = Math.max(0, Math.min(panelItems.length - 1, i));
  $('panelList').querySelectorAll('.item').forEach((el, k) => el.classList.toggle('sel', k === panelSel));
  const el = $('panelList').children[panelSel];
  if (el) el.scrollIntoView({ block: 'nearest' });
  showPanelWord();
}

$('panelList').addEventListener('click', (e) => {
  const item = e.target.closest('.item');
  if (item) selectPanel(+item.dataset.i);
});

$('panelDetail').addEventListener('click', async (e) => {
  const w = panelItems[panelSel];
  if (!w) return;
  if (e.target.id === 'panelStar') {
    await window.arabus.toggleFavorite(w);
    if (panel === 'favorites') await renderWords(); else showPanelWord();
  } else if (e.target.id === 'findInDict') {
    closePanel();
    q.value = w.ar;
    run();
  }
});

$('exportAnki').onclick = async () => {
  const res = await window.arabus.exportAnki(panel);
  $('panelMsg').textContent = res.ok
    ? `Сохранено ${res.count} сл. → ${res.file}. В Anki: Файл → Импорт.`
    : (res.canceled ? '' : `Не удалось: ${res.error}`);
};
$('clearHistory').onclick = async () => {
  await window.arabus.clearHistory();
  renderWords();
};

document.querySelectorAll('.tab, .bar-btn').forEach(b => {
  b.onclick = () => (panel === b.dataset.panel && b.classList.contains('bar-btn') ? closePanel() : openPanel(b.dataset.panel));
});
$('closePanel').onclick = closePanel;

// --- Настройки ---
async function renderSettings() {
  const s = await window.arabus.getSettings();
  $('setHotkey').value = s.hotkey || '';
  $('setTheme').value = s.theme;
  $('setScale').value = Math.round(s.fontScale * 100);
  $('setScaleVal').textContent = `${Math.round(s.fontScale * 100)}%`;
  $('setTop').checked = !!s.alwaysOnTop;
  $('setAutostart').checked = !!s.autostart;

  const providers = await window.arabus.translateProviders();
  const sel = $('setTranslator');
  sel.innerHTML = '<option value="off">выключен</option>'
    + providers.map(p => `<option value="${p.id}">${esc(p.name)}${p.needsKey ? ' (нужен ключ)' : ''}</option>`).join('');
  sel.value = s.translator || 'off';
  const chosen = providers.find(p => p.id === sel.value);
  $('setKeyRow').hidden = !(chosen && chosen.needsKey);
  $('setTranslatorKey').value = s.translatorKey || '';
  $('setTranslatorKey').placeholder = chosen && chosen.keyHint ? chosen.keyHint : '';

  $('settingsMsg').textContent = '';
}

async function saveSetting(patch) {
  const res = await window.arabus.setSettings(patch);
  $('settingsMsg').textContent = res.error || 'Сохранено';
  $('settingsMsg').classList.toggle('err', !!res.error);
  $('setHotkey').value = res.settings.hotkey || '';
}

$('setTheme').onchange = (e) => saveSetting({ theme: e.target.value });
$('setScale').oninput = (e) => { $('setScaleVal').textContent = `${e.target.value}%`; };
$('setScale').onchange = (e) => saveSetting({ fontScale: e.target.value / 100 });
$('setTop').onchange = (e) => saveSetting({ alwaysOnTop: e.target.checked });
$('setAutostart').onchange = (e) => saveSetting({ autostart: e.target.checked });
$('setTranslator').onchange = async (e) => { await saveSetting({ translator: e.target.value }); renderSettings(); };
$('setTranslatorKey').onchange = (e) => saveSetting({ translatorKey: e.target.value.trim() });

// Поле горячей клавиши: нажмите сочетание — оно запишется в формате Electron (Ctrl+Alt+K)
const hk = $('setHotkey');
hk.addEventListener('focus', () => { capturingHotkey = true; window.arabus.pauseHotkey(true); hk.placeholder = 'Нажмите сочетание…'; });
hk.addEventListener('blur', () => { capturingHotkey = false; window.arabus.pauseHotkey(false); hk.placeholder = ''; });
hk.addEventListener('keydown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Escape') { hk.blur(); renderSettings(); return; }
  const key = keyName(e.code);
  if (!key) return; // нажат только модификатор — ждём основную клавишу
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
  if (!mods.length && !/^F\d+$/.test(key)) {
    $('settingsMsg').textContent = 'Нужен хотя бы один модификатор: Ctrl, Alt, Shift или Win';
    $('settingsMsg').classList.add('err');
    return;
  }
  const accel = [...mods, key].join('+');
  hk.value = accel;
  hk.blur();
  saveSetting({ hotkey: accel });
});

function keyName(code) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code;
  const map = { Space: 'Space', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
    Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Insert: 'Insert',
    Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Enter: 'Enter' };
  return map[code] || null;
}

// --- Управление ---
function applyMode(m) {
  mode = m === 'exact' ? 'exact' : 'any';
  $('mode').textContent = mode === 'any' ? 'часть слова' : 'точно';
  $('mode').classList.toggle('on', mode === 'exact');
}

function toggleMode() {
  applyMode(mode === 'any' ? 'exact' : 'any');
  window.arabus.setSettings({ searchMode: mode }); // иначе режим сбрасывался при каждом запуске
  run();
}
$('mode').onclick = () => { toggleMode(); q.focus(); };

q.addEventListener('input', () => {
  if (panel) closePanel();
  // Пока ждём новый ответ, русская подсказка остаётся, только если всё ещё подходит; арабскую плашку не трогаем
  if (!AR_CHAR.test(q.value)) setGhost(suggestion.toLowerCase().startsWith(q.value.toLowerCase()) ? suggestion : '');
  clearTimeout(timer);
  timer = setTimeout(run, 60);
});

document.addEventListener('keydown', (e) => {
  if (capturingHotkey) return;
  const inPanelWords = panel === 'favorites' || panel === 'history';
  if (e.key === 'Escape') {
    if (panel) closePanel();
    else if (q.value) { q.value = ''; run(); }
    else window.arabus.hide();
    e.preventDefault();
  } else if (e.key === 'ArrowDown') { inPanelWords ? selectPanel(panelSel + 1) : select(selected + 1); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { inPanelWords ? selectPanel(panelSel - 1) : select(selected - 1); e.preventDefault(); }
  else if (e.key === 'PageDown') { detail.scrollBy(0, detail.clientHeight * 0.8); e.preventDefault(); }
  else if (e.key === 'PageUp') { detail.scrollBy(0, -detail.clientHeight * 0.8); e.preventDefault(); }
  // Подсказку принимает только Tab: в арабском письме стрелка вправо ведёт курсор назад по тексту
  else if (!panel && e.key === 'Tab' && suggestion) {
    q.value = suggestion;
    run();
    e.preventDefault();
  } else if (e.key === 'Tab') e.preventDefault();
  else if (e.ctrlKey && (e.code === 'KeyE')) { toggleMode(); e.preventDefault(); }
  else if (e.ctrlKey && (e.code === 'KeyD')) {
    if (inPanelWords && panelItems[panelSel]) {
      window.arabus.toggleFavorite(panelItems[panelSel]).then(() => (panel === 'favorites' ? renderWords() : showPanelWord()));
    } else toggleFavorite();
    e.preventDefault();
  }
});

list.addEventListener('click', (e) => {
  const item = e.target.closest('.item');
  if (item) select(+item.dataset.i);
  q.focus();
});

// Окно спрятали — просмотренное слово уходит в историю
window.arabus.onHidden(() => {
  if (current && q.value.trim()) window.arabus.addHistory(current);
});

// Короткое появление содержимого: само окно Windows показывает мгновенно, без перехода
function playOpenAnimation() {
  const shell = document.querySelector('.shell');
  shell.classList.remove('appear');
  void shell.offsetWidth; // перезапуск анимации
  shell.classList.add('appear');
  // Класс снимаем сразу после показа: пока он висит, элемент остаётся в отдельном
  // слое композитора, а там текст рисуется без субпиксельного сглаживания
  shell.addEventListener('animationend', () => shell.classList.remove('appear'), { once: true });
}

window.arabus.onShown(({ text, opened }) => {
  if (opened) playOpenAnimation();
  if (text) { closePanel(); q.value = text; }
  if (!panel) { q.focus(); q.select(); }
  checkReady().then(() => { if (text) run(); });
});
window.arabus.onNeedImport(() => showImport(null));
window.arabus.onOpenPanel((name) => openPanel(name));

window.arabus.getSettings().then(s => applyMode(s.searchMode));
checkReady();
q.focus();
