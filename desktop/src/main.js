// Арабус для ПК: окно-лаунчер по горячей клавише, иконка в трее, словарь полностью офлайн.

const { app, BrowserWindow, globalShortcut, ipcMain, Tray, Menu, dialog, nativeImage, nativeTheme, screen, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { importDictionary } = require('./importer');
const { Dictionary } = require('./search');
const { getSelectedText, cleanSelection } = require('./selection');
const { Store, ankiExport } = require('./store');
const { Translator } = require('./translate');
const { registerNativeHost } = require('./native-register');

const DATA_DIR = app.getPath('userData');
const DICT_FILE = path.join(DATA_DIR, 'bars.json.gz');
const BARS_PAGE = 'https://bars.bukra.ru/apple_dictionary';

let win = null;
let tray = null;
let dict = null;
let store = null;
let translator = null;
let hotkey = null;
let pageReady = false;
let hadFocus = false;
let pendingText = null;
let lastShownAt = 0;
let ignoreBlurUntil = 0;
let topMostTimer = null;

function migrateLegacyData() {
  try {
    if (fs.existsSync(DICT_FILE)) return;
    const appData = app.getPath('appData');
    const legacyDirs = [
      path.join(appData, 'arabus-desktop'),
      path.join(appData, 'Арабус'),
      path.join(appData, 'arabus')
    ];
    for (const dir of legacyDirs) {
      if (dir === DATA_DIR || !fs.existsSync(dir)) continue;
      if (!fs.existsSync(path.join(dir, 'bars.json.gz'))) continue;
      fs.mkdirSync(DATA_DIR, { recursive: true });
      for (const name of fs.readdirSync(dir)) {
        const src = path.join(dir, name);
        const dst = path.join(DATA_DIR, name);
        if (!fs.existsSync(dst) && fs.statSync(src).isFile()) {
          fs.copyFileSync(src, dst);
        }
      }
      break;
    }
  } catch (e) {
    console.warn('migrateLegacyData:', e.message);
  }
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', (_e, argv) => showWindow(wordFromArgv(argv)));

// Слово из командной строки: так нас зовёт SumatraPDF (кнопка на панели выделения).
// --word-file — временный файл в UTF-8 от ${selectionfile}, без ограничения на длину.
function wordFromArgv(argv) {
  const fileAt = argv.indexOf('--word-file');
  if (fileAt >= 0 && argv[fileAt + 1]) {
    try { return cleanSelection(fs.readFileSync(argv[fileAt + 1], 'utf8').replace(/^﻿/, '')); } catch { return ''; }
  }
  const wordAt = argv.indexOf('--word');
  return wordAt >= 0 && argv[wordAt + 1] ? cleanSelection(argv[wordAt + 1]) : '';
}

// --- Словарь ---
function loadDictionary() {
  if (!fs.existsSync(DICT_FILE)) return false;
  const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(DICT_FILE)).toString('utf8'));
  dict = new Dictionary(data);
  return true;
}

function saveImported(source) {
  const data = importDictionary(source);
  if (!data.roots.length) throw new Error('В файле не нашлось статей словаря');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DICT_FILE, zlib.gzipSync(JSON.stringify(data)));
  dict = new Dictionary(data);
  return dict.stats;
}

// Если архив уже лежит в «Загрузках» — предложим его без диалога выбора файла
function findDownloadedArchive() {
  const downloads = app.getPath('downloads');
  try {
    const name = fs.readdirSync(downloads).find(f => /^БАРС\.dictionary.*\.zip$/i.test(f));
    return name ? path.join(downloads, name) : null;
  } catch {
    return null;
  }
}

// --- Настройки ---
const bgColor = () => (nativeTheme.shouldUseDarkColors ? '#1f2120' : '#f7f8f7');

function applySettings() {
  const s = store.settings;
  nativeTheme.themeSource = s.theme;
  if (win) {
    win.setAlwaysOnTop(!!s.alwaysOnTop);
    win.setBackgroundColor(bgColor());
    win.webContents.setZoomFactor(s.fontScale);
  }
}

// Возвращает текст ошибки или null. При неудаче остаётся прежнее сочетание.
function setHotkey(accel) {
  const prev = hotkey;
  if (prev) globalShortcut.unregister(prev);
  let ok = false;
  try { ok = globalShortcut.register(accel, onHotkey); } catch { ok = false; }
  if (!ok) {
    if (prev) globalShortcut.register(prev, onHotkey);
    return `Сочетание ${accel} занято другой программой или не поддерживается`;
  }
  hotkey = accel;
  if (tray) rebuildTray();
  return null;
}

// --- Окно ---
function createWindow() {
  win = new BrowserWindow({
    width: 760,
    height: 520,
    show: false,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: !!store.settings.alwaysOnTop,
    // Фон сплошной: у прозрачного/acrylic окна Chromium отключает ClearType и текст мылится
    backgroundColor: bgColor(),
    roundedCorners: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true
    }
  });
  pageReady = false;
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.on('did-finish-load', () => {
    win.webContents.setZoomFactor(store.settings.fontScale);
    pageReady = true;
    // Слово, пришедшее до готовности страницы (запуск из SumatraPDF), отдаём сейчас
    if (pendingText !== null) { win.webContents.send('shown', pendingText); pendingText = null; }
  });
  win.on('focus', () => { hadFocus = true; });
  win.on('blur', () => {
    if (win.webContents.isDevToolsOpened() || dialogOpen) return;
    if (hotkeyBusy) return;
    if (Date.now() < ignoreBlurUntil) return;
    // Окно, открытое другой программой (кнопка в SumatraPDF), фокус от Windows не получает.
    // Прячем только то окно, которое было в фокусе, иначе оно исчезало бы сразу после появления.
    if (!hadFocus) return;
    win.hide();
  });
  win.on('hide', () => win.webContents.send('hidden'));
}

// opened = true запускает в окне анимацию появления
function sendShown(text, opened) {
  const payload = { text: text || '', opened: !!opened };
  if (pageReady) win.webContents.send('shown', payload);
  else pendingText = payload; // страница ещё грузится — отдадим на did-finish-load
}

// Прозрачность окна здесь намеренно не анимируется: при любом значении меньше 1
// Windows делает окно слоёным и отключает субпиксельное сглаживание (ClearType),
// после чего арабский текст с огласовками выглядит мылким. Проверено замером:
// доля пикселей с цветной окантовкой падала с 13,5 % до нуля. Появление анимируем в самой странице.
// inactive = показать, не забирая фокус у программы, из которой копируем выделение
function showWindow(text, opts = {}) {
  if (!win) createWindow();
  const cursor = screen.getCursorScreenPoint();
  const { workArea } = screen.getDisplayNearestPoint(cursor);
  const [w] = win.getSize();
  win.setPosition(Math.round(workArea.x + (workArea.width - w) / 2), Math.round(workArea.y + workArea.height * 0.18));
  hadFocus = false;
  const now = Date.now();
  lastShownAt = now;
  ignoreBlurUntil = now + 750;
  // Окно от фонового процесса Windows кладёт под остальные, даже при alwaysOnTop.
  // Поднимаем на уровень выше обычного «поверх всех», затем возвращаем обычный.
  win.setAlwaysOnTop(true, 'screen-saver');
  if (opts.inactive) win.showInactive(); else win.show();
  win.moveTop();
  if (!opts.inactive) win.focus();
  if (topMostTimer) clearTimeout(topMostTimer);
  topMostTimer = setTimeout(() => {
    topMostTimer = null;
    if (win && !win.isDestroyed()) {
      // На Windows смена уровня alwaysOnTop может вызвать кратковременный blur - защищаем окно
      ignoreBlurUntil = Math.max(ignoreBlurUntil, Date.now() + 250);
      win.setAlwaysOnTop(!!store.settings.alwaysOnTop, 'floating');
    }
  }, 400);
  sendShown(text, true);
}

function toggleWindow() {
  if (win && win.isVisible()) win.hide(); else showWindow();
}

// Горячая клавиша: если в активной программе выделено слово - сразу ищем его
let hotkeyBusy = false;
async function onHotkey() {
  if (win && win.isVisible() && win.isFocused()) {
    // Защита от автоповтора клавиши Alt+Shift+A сразу после открытия
    if (Date.now() - lastShownAt < 450) return;
    win.hide();
    return;
  }
  if (hotkeyBusy) return; // повторное нажатие, пока читаем выделение
  hotkeyBusy = true;
  try {
    // Окно показываем сразу, но без фокуса: Ctrl+C должен уйти в программу с текстом, а не нам.
    showWindow('', { inactive: true });
    let text = '';
    try { text = await getSelectedText(); } catch { text = ''; }
    if (!win || win.isDestroyed()) return;
    if (text) sendShown(text, false);
    ignoreBlurUntil = Math.max(ignoreBlurUntil, Date.now() + 500);
    lastShownAt = Date.now();
    win.focus();
  } finally {
    hotkeyBusy = false;
  }
}

// Пока открыт системный диалог (сохранение файла), окно теряет фокус — не прячем его
let dialogOpen = false;
async function withDialog(fn) {
  dialogOpen = true;
  try { return await fn(); } finally { dialogOpen = false; }
}

// --- Трей ---
function rebuildTray() {
  const autostart = app.getLoginItemSettings().openAtLogin;
  tray.setToolTip(`Камус - ${hotkey || 'горячая клавиша не задана'}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Открыть поиск${hotkey ? ` (${hotkey})` : ''}`, click: () => showWindow() },
    { label: 'Избранное', click: () => { showWindow(); win.webContents.send('open-panel', 'favorites'); } },
    { label: 'Настройки', click: () => { showWindow(); win.webContents.send('open-panel', 'settings'); } },
    { type: 'separator' },
    { label: 'Запускать вместе с Windows', type: 'checkbox', checked: autostart,
      click: (item) => { app.setLoginItemSettings({ openAtLogin: item.checked }); rebuildTray(); } },
    { label: 'Импортировать словарь заново…', click: () => { showWindow(); win.webContents.send('need-import'); } },
    { type: 'separator' },
    { label: 'Выход', click: () => app.quit() }
  ]));
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  rebuildTray();
  tray.on('click', () => toggleWindow());
}

// --- IPC ---
ipcMain.handle('status', () => ({
  ready: !!dict,
  stats: dict ? dict.stats : null,
  hotkey,
  archive: dict ? null : findDownloadedArchive()
}));
ipcMain.handle('search', (_, query, mode) => (dict ? dict.search(query, mode) : { lang: null, results: [] }));
ipcMain.handle('suggest', (_, query) => (dict ? dict.suggest(query) : []));
ipcMain.handle('root', (_, rootIndex) => (dict ? dict.rootArticle(rootIndex) : null));
ipcMain.handle('hide', () => win && win.hide());
ipcMain.handle('open-bars-page', () => shell.openExternal(BARS_PAGE));

ipcMain.handle('settings:get', () => ({
  ...store.settings,
  hotkey,
  autostart: app.getLoginItemSettings().openAtLogin
}));
ipcMain.handle('settings:set', (_, patch) => {
  let error = null;
  if (patch.hotkey && patch.hotkey !== hotkey) {
    error = setHotkey(patch.hotkey);
    if (error) delete patch.hotkey;
  }
  if ('autostart' in patch) {
    app.setLoginItemSettings({ openAtLogin: !!patch.autostart });
    delete patch.autostart;
    rebuildTray();
  }
  if (patch.fontScale) patch.fontScale = Math.min(1.6, Math.max(0.8, +patch.fontScale));
  store.setSettings(patch);
  applySettings();
  return { error, settings: { ...store.settings, hotkey, autostart: app.getLoginItemSettings().openAtLogin } };
});
// Пока пользователь нажимает новое сочетание в настройках, текущее не должно срабатывать
ipcMain.handle('hotkey:pause', (_, paused) => {
  if (!hotkey) return;
  if (paused) globalShortcut.unregister(hotkey);
  else if (!globalShortcut.isRegistered(hotkey)) globalShortcut.register(hotkey, onHotkey);
});

ipcMain.handle('translate', (_, text) => {
  const { translator: id, translatorKey: key } = store.settings;
  if (!id || id === 'off') return { off: true };
  return translator.get(text, id, key);
});
ipcMain.handle('translate:providers', () => Translator.list());

ipcMain.handle('fav:list', () => store.data.favorites);
ipcMain.handle('fav:is', (_, w) => store.isFavorite(w));
ipcMain.handle('fav:toggle', (_, w) => store.toggleFavorite(w));
ipcMain.handle('history:list', () => store.data.history);
ipcMain.handle('history:add', (_, w) => store.addHistory(w));
ipcMain.handle('history:clear', () => store.clearHistory());

ipcMain.handle('anki:export', async (_, which) => {
  const words = which === 'history' ? store.data.history : store.data.favorites;
  if (!words.length) return { ok: false, error: 'Список пуст' };
  const res = await withDialog(() => dialog.showSaveDialog(win, {
    title: 'Выгрузка для Anki',
    defaultPath: path.join(app.getPath('documents'), `kamus-${which === 'history' ? 'история' : 'избранное'}.txt`),
    filters: [{ name: 'Текст для Anki (табуляция)', extensions: ['txt'] }]
  }));
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  fs.writeFileSync(res.filePath, '﻿' + ankiExport(words), 'utf8'); // BOM: Anki и Excel узнают UTF-8
  return { ok: true, count: words.length, file: res.filePath };
});

ipcMain.handle('import', async (_, preset) => {
  let source = preset;
  if (!source) {
    const res = await withDialog(() => dialog.showOpenDialog(win, {
      title: 'Выберите БАРС.dictionary.zip',
      properties: ['openFile'],
      filters: [{ name: 'Словарь БАРС', extensions: ['zip'] }]
    }));
    if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    source = res.filePaths[0];
  }
  try {
    return { ok: true, stats: saveImported(source) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// --- Старт ---
app.whenReady().then(() => {
  migrateLegacyData();
  store = new Store(DATA_DIR);
  translator = new Translator(DATA_DIR);
  try { loadDictionary(); } catch (e) { dict = null; }
  applySettings();
  createWindow();
  createTray();
  const err = setHotkey(store.settings.hotkey);
  if (err) dialog.showErrorBox('Камус', `${err}. Задайте другое сочетание в настройках.`);
  // Связь с расширением Chrome: прописываем программу-посредник (ошибка здесь не мешает работе окна)
  try { registerNativeHost({ dictFile: DICT_FILE }); } catch (e) { console.warn('native host:', e.message); }
  // Первый запуск без словаря — сразу показываем окно импорта
  const startWord = wordFromArgv(process.argv);
  if (!dict || startWord || process.argv.includes('--show')) showWindow(startWord);
});

app.on('window-all-closed', (e) => e.preventDefault()); // живём в трее
app.on('will-quit', () => globalShortcut.unregisterAll());
