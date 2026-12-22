// Регистрация «программы-посредника» для расширения Chrome (Native Messaging).
// Chrome сам запускает её по запросу расширения и общается через stdin/stdout — сеть и открытые порты не нужны.
// Пишем только в HKCU (для текущего пользователя) и только свой ключ me.arabus.dict.

const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const HOST_NAME = 'me.arabus.dict';
// ID расширения фиксирован ключом «key» в manifest.json расширения
const EXTENSION_ID = 'bphflnniedgpjhgekepehddchhjlkknn';
const REG_KEYS = [
  'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\' + HOST_NAME,
  'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\' + HOST_NAME
];

function registerNativeHost({ dictFile }) {
  if (process.platform !== 'win32') return;
  // Папка с латинским путём: cmd.exe, через который Chrome запускает посредника, плохо дружит с кириллицей в пути
  const dir = path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'ArabusNative');
  fs.mkdirSync(dir, { recursive: true });

  const script = path.join(app.getAppPath(), 'src', 'native-host.js');
  const cmdFile = path.join(dir, 'arabus-host.cmd');
  // chcp 65001 — чтобы пути с кириллицей (папка словаря «Арабус») в следующих строках читались как UTF-8
  const cmd = [
    '@echo off',
    'chcp 65001 >nul',
    'set ELECTRON_RUN_AS_NODE=1',
    `set "ARABUS_DICT=${dictFile}"`,
    `"${process.execPath}" "${script}" %*`,
    ''
  ].join('\r\n');
  writeIfChanged(cmdFile, cmd);

  const manifestFile = path.join(dir, HOST_NAME + '.json');
  const manifest = {
    name: HOST_NAME,
    description: 'Арабус — офлайн-словарь для расширения Chrome',
    path: cmdFile,
    type: 'stdio',
    allowed_origins: [`chrome-extension://${EXTENSION_ID}/`]
  };
  writeIfChanged(manifestFile, JSON.stringify(manifest, null, 2));

  for (const key of REG_KEYS) {
    if (readDefault(key) === manifestFile) continue;
    execFileSync('reg', ['add', key, '/ve', '/t', 'REG_SZ', '/d', manifestFile, '/f'], { windowsHide: true, stdio: 'ignore' });
  }
}

function writeIfChanged(file, content) {
  try { if (fs.readFileSync(file, 'utf8') === content) return; } catch { /* файла ещё нет */ }
  fs.writeFileSync(file, content, 'utf8');
}

function readDefault(key) {
  try {
    const out = execFileSync('reg', ['query', key, '/ve'], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const m = out.match(/REG_SZ\s+(.+)\s*$/m);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

module.exports = { registerNativeHost, HOST_NAME, EXTENSION_ID };
