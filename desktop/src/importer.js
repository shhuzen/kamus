// Импорт словаря БАРС из архива для Apple Dictionary (БАРС.dictionary.zip или распакованная папка).
// Словарь в приложение не вшивается: пользователь скачивает его у БАРС сам, мы только читаем файл локально.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// --- ZIP: читаем центральный каталог и достаём один файл ---
function readZipEntry(zipPath, suffix) {
  const buf = fs.readFileSync(zipPath);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Файл не похож на zip-архив');

  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;

    if (!name.endsWith(suffix) || name.includes('__MACOSX')) continue;

    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lNameLen + lExtraLen;
    const data = buf.slice(start, start + compSize);
    if (method === 0) return data;
    if (method === 8) return zlib.inflateRawSync(data);
    throw new Error(`Неподдерживаемое сжатие в архиве: ${method}`);
  }
  throw new Error(`В архиве нет ${suffix} — это точно БАРС.dictionary.zip?`);
}

function readBodyData(source) {
  const stat = fs.statSync(source);
  if (stat.isDirectory()) {
    const candidates = [
      path.join(source, 'Contents', 'Body.data'),
      path.join(source, 'БАРС.dictionary', 'Contents', 'Body.data'),
      path.join(source, 'Body.data')
    ];
    const found = candidates.find(f => fs.existsSync(f));
    if (!found) throw new Error('В папке нет Contents/Body.data');
    return fs.readFileSync(found);
  }
  return readZipEntry(source, 'Contents/Body.data');
}

// --- Body.data: с 0x60 идут блоки [uint32 размер][uint32][uint32 распак. размер][zlib] ---
function decodeEntries(body) {
  const entries = [];
  let pos = 0x60;
  while (pos + 12 < body.length) {
    const size = body.readUInt32LE(pos);
    if (size === 0) break; // дальше нулевое заполнение
    entries.push(zlib.inflateSync(body.slice(pos + 12, pos + 4 + size)).toString('utf8'));
    pos += 4 + size;
  }
  return entries;
}

// --- Разбор статьи: корень + слова ---
// Берём только «листовые» div без вложенных div; обёртки article пропускаются сами
const DIV_RE = /<div[^>]* class="(root|ar_inf|transcription|transcirption|form|vocalization|opts|homonym_nr|translation)"[^>]*>([\s\S]*?)<\/div>/g;

function clean(html) {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[‎‏‪-‮]/g, '') // bidi-метки из исходника ломают вёрстку
    .replace(/\s+/g, ' ')
    .trim();
}

function parseEntry(xml) {
  const root = { id: 0, root: '', words: [] };
  const idMatch = xml.match(/<d:entry[^>]* id="(\d+)"/);
  root.id = idMatch ? +idMatch[1] : 0;

  let word = null;
  let m;
  DIV_RE.lastIndex = 0;
  while ((m = DIV_RE.exec(xml)) !== null) {
    const cls = m[1];
    const text = clean(m[2]);
    if (cls === 'root') { root.root = text; continue; }
    if (cls === 'ar_inf') {
      word = { ar: text, tr: '', form: '', voc: '', opts: '', hom: '', meaning: '' };
      root.words.push(word);
      continue;
    }
    if (!word) continue;
    if (cls === 'transcription' || cls === 'transcirption') word.tr = text.replace(/^\[|\]$/g, '');
    else if (cls === 'form') word.form = text;
    else if (cls === 'vocalization') word.voc = text;
    else if (cls === 'opts') word.opts = text;
    else if (cls === 'homonym_nr') word.hom = text;
    else if (cls === 'translation') word.meaning = text;
  }
  return root;
}

function importDictionary(source) {
  const entries = decodeEntries(readBodyData(source));
  const roots = entries.map(parseEntry).filter(r => r.words.length || r.root);
  return {
    source: 'БАРС — Большой арабско-русский словарь (bars.bukra.ru), на основе словаря Х. К. Баранова',
    importedAt: new Date().toISOString(),
    roots
  };
}

module.exports = { importDictionary };
