// Посредник Native Messaging: Chrome запускает его как Node (ELECTRON_RUN_AS_NODE=1) и шлёт запросы расширения.
// Протокол Chrome: каждое сообщение — 4 байта длины (little-endian) + JSON в UTF-8.
// Словарь читается из файла приложения (%APPDATA%\Арабус\bars.json.gz) один раз при первом запросе.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Dictionary } = require('./search');

const DICT_FILE = process.env.ARABUS_DICT || path.join(process.env.APPDATA || '', 'Арабус', 'bars.json.gz');
const SEARCH_URL = 'https://arabus.me/search/';

let dict = null;
function getDict() {
  if (!dict) {
    if (!fs.existsSync(DICT_FILE)) throw new Error('Словарь не импортирован: откройте приложение Арабус и укажите БАРС.dictionary.zip');
    dict = new Dictionary(JSON.parse(zlib.gunzipSync(fs.readFileSync(DICT_FILE)).toString('utf8')));
  }
  return dict;
}

// Формат ответа совпадает с тем, что расширение получало от arabus.me: ar / other / meaning / url
function toCard(e) {
  return {
    id: e.id,
    url: SEARCH_URL + encodeURIComponent(e.ar),
    ar: e.ar,
    tr: e.tr,
    other: [e.form, e.voc, e.opts].filter(Boolean).join(' '),
    meaning: e.meaning,
    root: e.root
  };
}

function handle(msg) {
  const d = getDict();
  if (msg.action === 'ping') return { ok: true, stats: d.stats };
  if (msg.action === 'search') {
    const { results } = d.search(String(msg.word || ''), msg.mode === 'exact' ? 'exact' : 'any', 60);
    return { query: msg.word, count: results.length, results: results.map(toCard) };
  }
  if (msg.action === 'detail') {
    const idx = +msg.id;
    if (!(idx >= 0 && idx < d.words.length)) throw new Error('Нет такого слова');
    const entry = d.entry(idx);
    const article = d.rootArticle(entry.rootIndex);
    return {
      word: toCard(entry),
      related: article.words.filter(w => w.id !== idx).map(w => toCard({ ...w, root: article.root }))
    };
  }
  throw new Error('Неизвестный запрос');
}

function send(obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]));
}

let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= 4) {
    const len = buf.readUInt32LE(0);
    if (buf.length < 4 + len) break;
    const raw = buf.slice(4, 4 + len).toString('utf8');
    buf = buf.slice(4 + len);
    let msg = {};
    try {
      msg = JSON.parse(raw);
      send({ reqId: msg.reqId, success: true, data: handle(msg) });
    } catch (e) {
      send({ reqId: msg.reqId, success: false, error: e.message });
    }
  }
});
process.stdin.on('end', () => process.exit(0));
