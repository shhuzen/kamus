// Проверка поиска словоформ на файле словаря пользователя: node test/morph.test.js [путь к БАРС.dictionary.zip]
const path = require('path');
const { importDictionary } = require('../src/importer');
const { Dictionary, normAr } = require('../src/search');

const zip = process.argv[2] || path.join(process.env.USERPROFILE, 'Downloads', 'БАРС.dictionary.zip');
const d = new Dictionary(importDictionary(zip));

// [запрос, ожидаемые заголовки (любой из), в первых N]
const CASES = [
  // артикль, союзы, предлоги
  ['وَالكِتَابُ', ['كتاب'], 3], ['بالقلم', ['قلم'], 3], ['للمدرسة', ['مدرسه'], 3],
  ['والمدرسة', ['مدرسه'], 3], ['فالبيت', ['بيت'], 3], ['وبالمسلمين', ['مسلم'], 3],
  // местоимения на конце
  ['كتابك', ['كتاب'], 3], ['مدرستها', ['مدرسه'], 3], ['كتابته', ['كتابه'], 3], ['بيتنا', ['بيت'], 3],
  // множественное число (+ местоимение)
  ['بِكُتُبِهِمْ', ['كتاب'], 5], ['بيوتهم', ['بيت'], 5], ['مدارسنا', ['مدرسه'], 5], ['سفهاؤهم', ['سفيه'], 3],
  ['المعلمون', ['معلم'], 3], ['معلميهم', ['معلم'], 3], ['مسلمين', ['مسلم'], 3], ['الطالبات', ['طالب', 'طالبه'], 3],
  // глаголы: прошедшее, настоящее, будущее
  ['يَكْتُبُونَ', ['كتب'], 3], ['كتبوا', ['كتب'], 3], ['سيكتب', ['كتب'], 3], ['تكتبين', ['كتب'], 3],
  ['نكتب', ['كتب'], 3], ['كتبتم', ['كتب'], 3], ['وجدناه', ['وجد'], 3], ['فقال', ['قال'], 3],
  ['يدرسون', ['درس'], 3], ['فذهبوا', ['ذهب'], 3],
  // слабые глаголы — через корень
  ['يقول', ['قال'], 5], ['يقولون', ['قال'], 5],
  // прежнее поведение не должно сломаться: слово как есть — первым
  ['ماء', ['ماء'], 1], ['كتاب', ['كتاب'], 1], ['ولد', ['ولد'], 1], ['فهم', ['فهم'], 1],
  ['بيت', ['بيت'], 1], ['سُفَهَا', ['سفيه'], 1], ['كُتُبٌ', ['كتاب'], 1], ['قلم', ['قلم'], 1]
];

// С огласовками: первым должно быть именно это слово (сравнение с огласовками, без танвина)
const VOWELED = [['وَالكِتَابُ', 'كِتَابٌ'], ['بِالكِتَابِ', 'كِتَابٌ'], ['وَالكُتَّابُ', 'كُتَّابٌ'], ['كُتُبٌ', 'كِتَابٌ']];
const strip = (s) => s.normalize('NFC').replace(/[ً-ٍْ]/g, '');

let fail = 0;
for (const [q, expect] of VOWELED) {
  const top = d.search(q, 'any').results[0];
  if (!top || strip(top.ar) !== strip(expect)) { fail++; console.log(`FAIL ${q} → первым ожидалось ${expect}, получено: ${top ? top.ar : '(пусто)'}`); }
}
for (const [q, expect, topN] of CASES) {
  const res = d.search(q, 'any').results;
  const keys = res.slice(0, topN).map(r => normAr(r.ar));
  const ok = keys.some(k => expect.includes(k));
  if (!ok) { fail++; console.log(`FAIL ${q} → ожидалось ${expect.join('/')} в топ-${topN}, получено: ${keys.join(' ') || '(пусто)'}`); }
}
console.log(`Словоформы и огласовки: ${CASES.length + VOWELED.length - fail}/${CASES.length + VOWELED.length} OK`);

// Регрессия по всему словарю: каждое заголовочное слово находит само себя первым среди точных совпадений
let selfFail = 0, errors = 0, maxMs = 0;
const t0 = Date.now();
for (let i = 0; i < d.words.length; i++) {
  const e = d.entry(i);
  try {
    const t = Date.now();
    const res = d.search(e.ar, 'any').results;
    maxMs = Math.max(maxMs, Date.now() - t);
    // с огласовками: само слово должно быть среди первых результатов с той же основой
    const sameKey = res.filter(r => normAr(r.ar) === normAr(e.ar));
    if (!res.length || normAr(res[0].ar) !== normAr(e.ar) && !res.slice(0, 3).some(r => r.id === i)) {
      if (!sameKey.length) selfFail++;
    }
  } catch (err) { errors++; if (errors < 3) console.log('ERROR', e.ar, err.message); }
}
console.log(`Самопоиск по ${d.words.length} словам: не нашли себя ${selfFail}, исключений ${errors}, макс. ${maxMs} мс, всего ${((Date.now() - t0) / 1000).toFixed(1)} с`);

// Синтетика: «و + ال + слово» для существительных из словаря
let synth = 0, synthOk = 0;
for (let i = 0; i < d.words.length; i += 7) {
  const k = d.words[i].key;
  if (k.length < 3 || k.startsWith('ال') || /^[وفبكلس]/.test(k)) continue;
  synth++;
  const res = d.search('وال' + k, 'any').results.slice(0, 5).map(r => normAr(r.ar));
  if (res.includes(k)) synthOk++;
}
console.log(`«وال + слово»: ${synthOk}/${synth} (${(100 * synthOk / synth).toFixed(1)}%)`);
process.exit(fail || errors ? 1 : 0);
