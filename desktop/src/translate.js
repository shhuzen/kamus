// Машинный перевод — дополнение к словарю, отдельной строкой внизу окна.
// Запрос уходит во внешний сервис, поэтому перевод отключается в настройках
// и кэшируется: повторный просмотр слова не шлёт ничего и работает без сети.

const fs = require('fs');
const path = require('path');

// Запросы идём через сетевой движок Electron: он ходит как браузер и учитывает
// системный прокси. Вне Electron (в тестах) остаётся обычный fetch.
let httpGet = (...a) => fetch(...a);
try {
  const { net } = require('electron');
  if (net && net.fetch) httpGet = (...a) => net.fetch(...a);
} catch { /* не Electron — остаётся обычный fetch */ }

const CACHE_LIMIT = 2000;
const TIMEOUT_MS = 8000;

const PROVIDERS = {
  google: {
    name: 'Google',
    needsKey: false,
    // Точка translate_a — та же, что у веб-версии Google Переводчика: ключ не нужен,
    // но это не официальный программный интерфейс, и Google вправе её ограничить.
    async translate(text, from, to) {
      const url = 'https://translate.googleapis.com/translate_a/single'
        + `?client=gtx&sl=${from}&tl=${to}&dt=t&q=${encodeURIComponent(text)}`;
      const res = await httpGet(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      if (res.status === 429) throw new Error('RATE_LIMIT');
      if (!res.ok) throw new Error(`Google ответил ${res.status}`);
      const data = await res.json();
      const out = (data[0] || []).map(s => (Array.isArray(s) ? s[0] : '')).filter(Boolean).join('');
      if (!out) throw new Error('Google вернул пустой ответ');
      return { text: out, detected: data[2] || from };
    }
  },

  deepl: {
    name: 'DeepL',
    needsKey: true,
    keyHint: 'Ключ DeepL API (бесплатный оканчивается на :fx)',
    async translate(text, from, to, key) {
      if (!key) throw new Error('Нужен ключ DeepL');
      // Бесплатные ключи обслуживает отдельный адрес
      const host = key.trim().endsWith(':fx') ? 'api-free.deepl.com' : 'api.deepl.com';
      const res = await httpGet(`https://${host}/v2/translate`, {
        method: 'POST',
        headers: {
          'Authorization': `DeepL-Auth-Key ${key.trim()}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({ text, source_lang: from.toUpperCase(), target_lang: to.toUpperCase() }),
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      if (res.status === 429) throw new Error('RATE_LIMIT');
      if (res.status === 403) throw new Error('DeepL отклонил ключ');
      if (res.status === 456) throw new Error('У ключа DeepL закончился месячный объём');
      if (!res.ok) throw new Error(`DeepL ответил ${res.status}`);
      const data = await res.json();
      const first = (data.translations || [])[0];
      if (!first || !first.text) throw new Error('DeepL вернул пустой ответ');
      return { text: first.text, detected: (first.detected_source_language || from).toLowerCase() };
    }
  }
};

const AR = /[ء-ي]/;

// Направление определяется по самому тексту: арабское слово переводим на русский и наоборот
function direction(text) {
  return AR.test(text) ? { from: 'ar', to: 'ru' } : { from: 'ru', to: 'ar' };
}

class Translator {
  constructor(dir) {
    this.file = path.join(dir, 'translations.json');
    this.cache = {};
    this.pausedUntil = 0;
    try { this.cache = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* кэша ещё нет */ }
  }

  saveCache() {
    const keys = Object.keys(this.cache);
    if (keys.length > CACHE_LIMIT) {
      keys.sort((a, b) => this.cache[a].t - this.cache[b].t)
        .slice(0, keys.length - CACHE_LIMIT)
        .forEach(k => delete this.cache[k]);
    }
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.cache));
    fs.renameSync(tmp, this.file);
  }

  static list() {
    return Object.entries(PROVIDERS).map(([id, p]) => ({ id, name: p.name, needsKey: p.needsKey, keyHint: p.keyHint || '' }));
  }

  // Возвращает { text, provider, from, to, cached } либо { error }
  async get(text, providerId, key) {
    const query = String(text || '').trim();
    if (!query) return { error: 'Пустой запрос' };
    const provider = PROVIDERS[providerId];
    if (!provider) return { error: 'Переводчик не выбран' };

    const { from, to } = direction(query);
    const cacheKey = `${providerId}:${from}>${to}:${query}`;
    const hit = this.cache[cacheKey];

    if (Date.now() < this.pausedUntil) {
      if (hit) return { text: hit.text, provider: provider.name, from, to, cached: true };
      return { error: 'Переводчик ограничил частоту запросов, подождите немного' };
    }

    try {
      const res = await provider.translate(query, from, to, key);
      this.cache[cacheKey] = { t: Date.now(), text: res.text };
      this.saveCache();
      return { text: res.text, provider: provider.name, from, to, cached: false };
    } catch (e) {
      // Нет сети или сервис недоступен — отдаём сохранённый перевод, если он есть
      if (e.message === 'RATE_LIMIT') this.pausedUntil = Date.now() + 60000;
      if (hit) return { text: hit.text, provider: provider.name, from, to, cached: true };
      if (e.message === 'RATE_LIMIT') return { error: 'Переводчик ограничил частоту запросов, подождите немного' };
      const offline = /fetch failed|ENOTFOUND|ERR_|timed out|aborted|network/i.test(e.message);
      return { error: offline ? 'Нет связи с переводчиком' : e.message };
    }
  }
}

module.exports = { Translator, PROVIDERS };
