// Офлайн-поиск по словарю: арабский (без огласовок, по слову и по корню) и русский (по переводу).

const { stemCandidates, MIN_STEM } = require('./morph');

const AR_LETTER = /[ء-يٱ-ۓ]/;
const DIACRITICS = /[ؐ-ًؚ-ٰٟۖ-ۭـ]/g; // огласовки и татвиль

function normAr(s) {
  return s
    .replace(DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^ء-ي]/g, '')
    // Конечная хамза пишется не всегда: سُفَهَا = سُفَهَاءُ. Короткие слова не трогаем: ماء ≠ ما
    .replace(/^(.{2,})اء$/, '$1ا');
}

// С огласовками, но без танвина/сукуна и без различий в написании алифа — чтобы كُتُبٌ отличить от كَتَبَ
function vocAr(s) {
  // NFC: шадда и огласовка могут стоять в любом порядке (كُتَّاب / كُتَّاب) — приводим к одному
  return s.normalize('NFC')
    .replace(/[ً-ٍْـ‎‏]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[^ء-ْ]/g, '');
}

function normRu(s) {
  return s.toLowerCase().replace(/ё/g, 'е');
}

const isArabic = s => AR_LETTER.test(s);

class Dictionary {
  constructor(data) {
    this.roots = data.roots;
    this.words = [];      // плоский список: { r: индекс корня, w: индекс слова, key: норм. арабский }
    this.ruTokens = [];   // [токен, индекс в words]
    this.rootKeys = this.roots.map(r => normAr(r.root));

    this.roots.forEach((root, ri) => {
      root.words.forEach((word, wi) => {
        const idx = this.words.length;
        // forms — арабские формы из грамматики статьи: мн. число, ж. род и т.п. (سُفَهَاءُ → سَفِيهٌ)
        const forms = `${word.opts} ${word.voc}`.split(/\s+/).filter(isArabic).map(normAr).filter(Boolean);
        const arTokens = `${word.opts} ${word.voc}`.split(/\s+/).filter(isArabic);
        this.words.push({ r: ri, w: wi, key: normAr(word.ar), forms, voc: [word.ar, ...arTokens].map(vocAr) });
        // Русские слова из перевода; арабские вставки внутри перевода в индекс не идут
        const tokens = new Set(normRu(word.meaning).match(/[а-я]{2,}/g) || []);
        tokens.forEach(t => this.ruTokens.push([t, idx]));
      });
    });
    // Точный индекс для разбора словоформ: основа → слова (по заголовку и по формам) и корень → индекс корня
    this.byKey = new Map();
    this.words.forEach((x, idx) => {
      for (const k of [x.key, ...x.forms]) {
        if (!this.byKey.has(k)) this.byKey.set(k, []);
        const arr = this.byKey.get(k);
        if (arr[arr.length - 1] !== idx) arr.push(idx);
      }
    });
    this.byRoot = new Map();
    this.rootKeys.forEach((k, ri) => {
      if (!this.byRoot.has(k)) this.byRoot.set(k, []);
      this.byRoot.get(k).push(ri);
    });
    this.ruTokens.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
  }

  entry(idx) {
    const { r, w } = this.words[idx];
    const root = this.roots[r];
    return { id: idx, rootIndex: r, root: root.root, ...root.words[w] };
  }

  rootArticle(rootIndex) {
    const root = this.roots[rootIndex];
    const base = this.words.findIndex(x => x.r === rootIndex);
    return {
      root: root.root,
      words: root.words.map((w, i) => ({ id: base + i, ...w }))
    };
  }

  // Бинарный поиск первой позиции токена >= prefix
  lowerBound(prefix) {
    let lo = 0, hi = this.ruTokens.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.ruTokens[mid][0] < prefix) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  // mode: 'any' — по части слова/префиксу, 'exact' — точное совпадение
  search(query, mode = 'any', limit = 60) {
    const q = query.trim();
    if (!q) return { lang: null, results: [] };

    if (isArabic(q)) {
      // Несколько слов (выделили фразу из книги) — ищем каждое и склеиваем, без повторов
      const parts = q.split(/[\s،؛؟.,;:!?«»"()]+/).filter(isArabic);
      if (parts.length > 1) {
        const seen = new Set();
        const merged = [];
        for (const part of parts) {
          for (const r of this.searchAr(normAr(part), mode, limit, vocAr(part))) {
            if (!seen.has(r.id)) { seen.add(r.id); merged.push(r); }
          }
        }
        return { lang: 'ar', results: merged.slice(0, limit) };
      }
      return { lang: 'ar', results: this.searchAr(normAr(q), mode, limit, vocAr(q)) };
    }
    return { lang: 'ru', results: this.searchRu(normRu(q), mode, limit) };
  }

  searchAr(key, mode, limit, voc = '') {
    if (!key) return [];
    // Набрано с огласовками — совпадение огласовок важнее (كُتُبٌ → كِتَابٌ с мн. كُتُبٌ, а не глагол كَتَبَ)
    const voweled = voc.length > key.length;
    const scored = [];
    this.words.forEach((x, idx) => {
      let score = null;
      if (voweled && x.voc[0] === voc) score = -2;
      else if (voweled && x.voc.includes(voc)) score = -1;
      else if (x.key === key) score = 0;
      else if (x.forms.includes(key)) score = 0.5;               // мн. число или другая форма слова
      else if (this.rootKeys[x.r] === key) score = 1;            // слово из этого корня
      else if (mode === 'any' && x.key.startsWith(key)) score = 2;
      else if (mode === 'any' && x.forms.some(f => f.startsWith(key))) score = 2.5;
      else if (mode === 'any' && x.key.includes(key)) score = 3;
      if (score !== null) scored.push([score, x.key.length, idx]);
    });
    // Словоформа из текста (وَالكِتَابُ, يَكْتُبُونَ): разбор включается, только если слово не нашлось как есть
    if (!scored.some(s => s[0] <= 0.5)) {
      const have = new Set(scored.map(s => s[2]));
      for (const [stem, cost] of this.stemMatches(key)) {
        for (const idx of stem.words) {
          // Огласовки слова целиком входят в набранную форму (وَالكِتَابُ ⊃ كِتَاب) — это оно, а не كُتَّاب
          const vowelBonus = voweled && voc.includes(this.words[idx].voc[0]) ? 0.05 : 0;
          const score = 1.2 + cost / 10 - vowelBonus;
          if (have.has(idx)) { const s = scored.find(x => x[2] === idx); if (s[0] > score) s[0] = score; continue; }
          have.add(idx);
          scored.push([score, this.words[idx].key.length, idx]);
        }
      }
    }
    scored.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    return scored.slice(0, limit).map(s => this.entry(s[2]));
  }

  // Основы, которые точно есть в словаре: [{ words: [индексы] }, цена разбора], лучшие первыми
  stemMatches(key) {
    const found = [];
    for (const [stem, cost] of stemCandidates(key)) {
      if (stem.length < MIN_STEM && !this.byRoot.has(stem)) continue;
      const words = [...(this.byKey.get(stem) || [])];
      // Основа совпала с корнем (يقول → قول) — берём слова корня, глаголы первыми
      if (!words.length && stem.length >= MIN_STEM) {
        for (const ri of this.byRoot.get(stem) || []) {
          this.words.forEach((x, idx) => { if (x.r === ri) words.push(idx); });
        }
        if (words.length) found.push([{ words }, cost + 1]);
        continue;
      }
      if (words.length) found.push([{ words }, cost]);
    }
    found.sort((a, b) => a[1] - b[1]);
    // Берём только самые дешёвые разборы: длинная цепочка отрезаний чаще ошибочна
    const best = found.length ? found[0][1] : 0;
    return found.filter(f => f[1] <= best + 1);
  }

  searchRu(q, mode, limit) {
    const words = q.match(/[а-я]+/g);
    if (!words) return [];
    const last = words[words.length - 1];
    const byIdx = new Map();

    // Каждое слово запроса должно найтись в переводе; последнее — по префиксу (пока печатают)
    const matchesFor = (w, prefix) => {
      const set = new Map();
      for (let i = this.lowerBound(w); i < this.ruTokens.length; i++) {
        const [tok, idx] = this.ruTokens[i];
        if (!tok.startsWith(w)) break;
        if (!prefix && tok !== w) continue;
        // Чем длиннее слово при неполном совпадении, тем ниже: «кни» → «книга» выше «книготорговец»
        const score = tok === w ? 0 : 1 + Math.min(tok.length - w.length, 9) / 10;
        if (!set.has(idx) || set.get(idx) > score) set.set(idx, score);
      }
      return set;
    };

    words.forEach((w, i) => {
      const isLast = i === words.length - 1;
      const m = matchesFor(w, mode === 'any' && isLast);
      if (i === 0) m.forEach((s, idx) => byIdx.set(idx, s));
      else for (const idx of [...byIdx.keys()]) {
        if (!m.has(idx)) byIdx.delete(idx); else byIdx.set(idx, byIdx.get(idx) + m.get(idx));
      }
    });

    // Выше — где запрос стоит в начале перевода (основное значение), а не в примере
    const scored = [...byIdx].map(([idx, s]) => {
      const e = this.entry(idx);
      const meaning = normRu(e.meaning).replace(/^[\d.)\s]+/, '');
      const pos = meaning.indexOf(last);
      // 0 — перевод начинается ровно с этого слова («дом;»), 1 — со словосочетания («дом умалишённых»)
      const whole = new RegExp(`^${last}[а-я]{0,3}(?:[;,.]|$)`).test(meaning);
      const head = whole ? 0 : pos >= 0 && pos < 4 ? 1 : pos >= 0 && pos < 40 ? 2 : 3;
      return [head * 10 + s, meaning.length, idx, e];
    });
    scored.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    return scored.slice(0, limit).map(s => s[3]);
  }

  // Автодополнение: заголовочные слова (ар.) или русские слова из переводов
  suggest(query, limit = 8) {
    const q = query.trim();
    if (!q) return [];
    if (isArabic(q)) {
      const key = normAr(q);
      const out = [];
      const seen = new Set();
      for (const x of this.words) {
        if (x.key.startsWith(key) && !seen.has(x.key)) {
          seen.add(x.key);
          out.push(this.roots[x.r].words[x.w].ar);
          if (out.length >= limit * 4) break;
        }
      }
      return out.sort((a, b) => normAr(a).length - normAr(b).length).slice(0, limit);
    }
    const words = normRu(q).match(/[а-я]+/g);
    if (!words) return [];
    const last = words[words.length - 1];
    const prefix = q.slice(0, q.toLowerCase().lastIndexOf(last.slice(0, 1)));
    const counts = new Map();
    for (let i = this.lowerBound(last); i < this.ruTokens.length; i++) {
      const tok = this.ruTokens[i][0];
      if (!tok.startsWith(last)) break;
      counts.set(tok, (counts.get(tok) || 0) + 1);
    }
    return [...counts]
      .sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)
      .slice(0, limit)
      .map(([tok]) => prefix + tok);
  }

  get stats() {
    return { roots: this.roots.length, words: this.words.length };
  }
}

module.exports = { Dictionary, normAr };
