// Настройки, избранное и история — %APPDATA%\Арабус\user.json.
// Слова хранятся целиком (ar, tr, перевод…), а не только индексом: переимпорт словаря их не ломает.

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  settings: { hotkey: 'Alt+Shift+A', theme: 'system', fontScale: 1, alwaysOnTop: true, searchMode: 'any',
    translator: 'google', translatorKey: '' },
  favorites: [],
  history: []
};
const HISTORY_LIMIT = 300;

class Store {
  constructor(dir) {
    this.file = path.join(dir, 'user.json');
    this.data = JSON.parse(JSON.stringify(DEFAULTS));
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data.settings = { ...DEFAULTS.settings, ...(saved.settings || {}) };
      this.data.favorites = Array.isArray(saved.favorites) ? saved.favorites : [];
      this.data.history = Array.isArray(saved.history) ? saved.history : [];
    } catch { /* первый запуск или битый файл — начинаем с умолчаний */ }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    // Сначала во временный файл: если процесс оборвётся на записи, user.json не испортится
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    fs.renameSync(tmp, this.file);
  }

  get settings() { return this.data.settings; }

  setSettings(patch) {
    this.data.settings = { ...this.data.settings, ...patch };
    this.save();
    return this.data.settings;
  }

  // Ключ слова: само слово с огласовками + номер омонима (у омонимов одинаковое написание)
  static key(w) { return `${w.ar}|${w.hom || ''}`; }

  static pick(w) {
    return { ar: w.ar, hom: w.hom || '', tr: w.tr || '', form: w.form || '', voc: w.voc || '',
      opts: w.opts || '', meaning: w.meaning || '', root: w.root || '' };
  }

  isFavorite(w) {
    const k = Store.key(w);
    return this.data.favorites.some(f => Store.key(f) === k);
  }

  toggleFavorite(w) {
    const k = Store.key(w);
    const i = this.data.favorites.findIndex(f => Store.key(f) === k);
    if (i >= 0) this.data.favorites.splice(i, 1);
    else this.data.favorites.unshift({ ...Store.pick(w), added: new Date().toISOString() });
    this.save();
    return i < 0;
  }

  addHistory(w) {
    const k = Store.key(w);
    this.data.history = this.data.history.filter(h => Store.key(h) !== k);
    this.data.history.unshift({ ...Store.pick(w), seen: new Date().toISOString() });
    this.data.history.length = Math.min(this.data.history.length, HISTORY_LIMIT);
    this.save();
  }

  clearHistory() {
    this.data.history = [];
    this.save();
  }
}

// Выгрузка для Anki: текстовый файл с табуляцией. Заголовки #separator/#html/#tags понимает Anki 2.1.55+,
// в старых версиях при импорте достаточно выбрать «разделитель: табуляция».
function ankiExport(words) {
  const cell = (s) => String(s || '').replace(/[\t\r\n]+/g, ' ').replace(/</g, '&lt;');
  const lines = ['#separator:tab', '#html:true', '#tags column:5',
    '#columns:Арабский\tТранскрипция\tГрамматика\tПеревод\tТеги'];
  for (const w of words) {
    const grammar = [w.form, w.voc, w.opts].filter(Boolean).join(' ');
    lines.push([cell(w.ar), cell(w.tr), cell(grammar), cell(w.meaning), 'arabus'].join('\t'));
  }
  return lines.join('\n') + '\n';
}

module.exports = { Store, ankiExport };
