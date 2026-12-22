const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('arabus', {
  status: invoke('status'),
  search: invoke('search'),
  suggest: invoke('suggest'),
  root: invoke('root'),
  importDictionary: invoke('import'),
  openBarsPage: invoke('open-bars-page'),
  hide: invoke('hide'),

  getSettings: invoke('settings:get'),
  setSettings: invoke('settings:set'),
  pauseHotkey: invoke('hotkey:pause'),

  translate: invoke('translate'),
  translateProviders: invoke('translate:providers'),

  favorites: invoke('fav:list'),
  isFavorite: invoke('fav:is'),
  toggleFavorite: invoke('fav:toggle'),
  history: invoke('history:list'),
  addHistory: invoke('history:add'),
  clearHistory: invoke('history:clear'),
  exportAnki: invoke('anki:export'),

  onShown: (cb) => ipcRenderer.on('shown', (_, data) => cb(data)),
  onHidden: (cb) => ipcRenderer.on('hidden', () => cb()),
  onNeedImport: (cb) => ipcRenderer.on('need-import', () => cb()),
  onOpenPanel: (cb) => ipcRenderer.on('open-panel', (_, name) => cb(name))
});
