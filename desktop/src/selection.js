// Слово, выделенное в любой программе: шлём Ctrl+C активному окну, читаем буфер и возвращаем его как было.

const { clipboard } = require('electron');

let user32 = null;
let keybd_event, GetClipboardSequenceNumber, GetAsyncKeyState;

function init() {
  if (user32 !== null) return !!user32;
  try {
    const koffi = require('koffi');
    user32 = koffi.load('user32.dll');
    keybd_event = user32.func('void __stdcall keybd_event(uint8_t bVk, uint8_t bScan, uint32_t dwFlags, uintptr_t dwExtraInfo)');
    GetClipboardSequenceNumber = user32.func('uint32_t __stdcall GetClipboardSequenceNumber()');
    GetAsyncKeyState = user32.func('int16_t __stdcall GetAsyncKeyState(int vKey)');
    return true;
  } catch (e) {
    user32 = false; // без koffi просто открываем пустое окно
    return false;
  }
}

const VK = { SHIFT: 0x10, CONTROL: 0x11, MENU: 0x12, LWIN: 0x5b, RWIN: 0x5c, C: 0x43 };
const KEYUP = 0x0002;
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const isDown = (vk) => (GetAsyncKeyState(vk) & 0x8000) !== 0;

function snapshotClipboard() {
  const formats = clipboard.availableFormats();
  const snap = { formats };
  if (formats.some(f => f.startsWith('text/plain'))) snap.text = clipboard.readText();
  if (formats.includes('text/html')) snap.html = clipboard.readHTML();
  if (formats.includes('text/rtf')) snap.rtf = clipboard.readRTF();
  if (formats.some(f => f.startsWith('image/'))) snap.image = clipboard.readImage();
  return snap;
}

function restoreClipboard(snap) {
  const data = {};
  if (snap.text !== undefined) data.text = snap.text;
  if (snap.html) data.html = snap.html;
  if (snap.rtf) data.rtf = snap.rtf;
  if (snap.image && !snap.image.isEmpty()) data.image = snap.image;
  if (Object.keys(data).length) clipboard.write(data); else clipboard.clear();
}

// Нажатие Ctrl+C. Пользователь ещё держит Alt+Shift от горячей клавиши: если не отпустить их,
// программа получит Ctrl+Alt+Shift+C. Ctrl жмём ДО отпускания Alt, иначе одиночное отпускание Alt
// активирует строку меню в окне (Блокнот, Word и т.п.).
function sendCopy() {
  keybd_event(VK.CONTROL, 0, 0, 0);
  for (const vk of [VK.MENU, VK.SHIFT, VK.LWIN, VK.RWIN]) if (isDown(vk)) keybd_event(vk, 0, KEYUP, 0);
  keybd_event(VK.C, 0, 0, 0);
  keybd_event(VK.C, 0, KEYUP, 0);
  keybd_event(VK.CONTROL, 0, KEYUP, 0);
}

// Короткая выдержка: длинный абзац в поиск не годится — берём не больше 60 символов
function cleanSelection(text) {
  const t = (text || '').replace(/[‎‏‪-‮]/g, '').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 200) return '';
  return t.length > 60 ? t.slice(0, 60).replace(/\s+\S*$/, '') : t;
}

async function getSelectedText() {
  if (!init()) return '';
  const before = GetClipboardSequenceNumber();
  const snap = snapshotClipboard();

  sendCopy();

  // Ждём, пока программа положит выделение в буфер (обычно 20–80 мс)
  let changed = false;
  for (let i = 0; i < 20; i++) {
    await wait(8);
    if (GetClipboardSequenceNumber() !== before) { changed = true; break; }
  }
  if (!changed) return ''; // ничего не выделено — буфер не трогали

  await wait(10); // некоторые программы кладут несколько форматов подряд
  const text = clipboard.readText();
  restoreClipboard(snap);
  return cleanSelection(text);
}

module.exports = { getSelectedText, cleanSelection };
