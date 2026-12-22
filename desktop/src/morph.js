// Разбор словоформы из живого текста: отрезаем приставки и окончания и получаем варианты основы.
// Вход и выход — уже нормализованные строки (без огласовок, أإآ→ا, ة→ه, ى→ي, ؤ→و, ئ→ي — см. normAr).
// Варианты лишь предлагаются: в поиске принимается только основа, которая точно есть в словаре.

// Союзы и предлоги, слитые со словом (порядок: союз → предлог/будущее → артикль)
const CONJ = ['و', 'ف'];
const PREP = ['ب', 'ك', 'ل', 'س'];

// Личные местоимения на конце слова (длинные раньше коротких)
const PRON = ['كما', 'هما', 'كم', 'كن', 'هم', 'هن', 'نا', 'ني', 'ها', 'ه', 'ك', 'ي'];

// Окончания числа, рода и спряжения (длинные раньше коротких)
// نا — «мы» у глагола прошедшего времени (وجدنا + ه)
const INFL = ['تما', 'تمو', 'ات', 'ون', 'ين', 'ان', 'وا', 'تم', 'تن', 'تا', 'نا', 'ت', 'ه', 'ي', 'ا', 'ن'];

// Приставки настоящего времени: ي ت ن ا (أ уже нормализована в ا)
const PRES = ['ي', 'ت', 'ن', 'ا'];

const MIN_STEM = 3;

function addVariants(stem, cost, out) {
  if (stem.length < MIN_STEM - 1) return;
  const push = (s, c) => {
    if (s.length >= MIN_STEM - 1 && (!out.has(s) || out.get(s) > c)) out.set(s, c);
  };
  push(stem, cost);
  // كتابت(ه) → كتابه: та марбута перед местоимением пишется как ت
  if (stem.endsWith('ت')) push(stem.slice(0, -1) + 'ه', cost);
  // سفهاو(هم) → سفها: хамза после алифа сидит на و/ي перед окончанием
  if (/ا[وي]$/.test(stem)) push(stem.slice(0, -1), cost);
  // Мн. число женского рода -ات / -ه: مدرس(ات) → مدرسه
  push(stem + 'ه', cost + 0.5);
}

// Все варианты основы с «ценой» (сколько отрезано). Чем меньше цена, тем вероятнее разбор.
function stemCandidates(word) {
  const out = new Map();
  if (!word || word.length < MIN_STEM) return out;

  // 1. Приставки: союз, предлог/частица будущего, артикль (в т.ч. لل = ل + ال)
  const prefixed = [[word, 0]];
  for (const c of CONJ) if (word.startsWith(c)) prefixed.push([word.slice(1), 1]);
  for (const [w, cost] of [...prefixed]) {
    for (const p of PREP) if (w.startsWith(p)) prefixed.push([w.slice(1), cost + 1]);
    if (w.startsWith('لل')) prefixed.push([w.slice(2), cost + 1]); // للكتاب = ل + الكتاب
  }
  for (const [w, cost] of [...prefixed]) {
    if (w.startsWith('ال')) prefixed.push([w.slice(2), cost + 0.5]);
  }

  // 2. Окончания: местоимение, затем окончание числа/спряжения (до двух слоёв)
  for (const [w, cost] of prefixed) {
    const layers = [[w, cost]];
    for (const p of PRON) if (w.endsWith(p) && w.length - p.length >= MIN_STEM - 1) layers.push([w.slice(0, -p.length), cost + 1]);
    for (const [s, c] of [...layers]) {
      for (const f of INFL) if (s.endsWith(f) && s.length - f.length >= MIN_STEM - 1) layers.push([s.slice(0, -f.length), c + 1]);
    }
    for (const [s, c] of layers) {
      addVariants(s, c, out);
      // 3. Глагол настоящего времени: يكتب → كتب
      for (const p of PRES) if (s.startsWith(p) && s.length - 1 >= MIN_STEM) addVariants(s.slice(1), c + 1, out);
    }
  }
  out.delete(word); // сам запрос ищется обычным путём
  return out;
}

module.exports = { stemCandidates, MIN_STEM };
