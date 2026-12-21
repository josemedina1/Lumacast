// Mini chat de la burbuja flotante: solo estos canales hacia el proceso principal.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lumaChat', {
  grow: full => ipcRenderer.invoke('wchat-grow', !!full),
  close: () => ipcRenderer.invoke('wchat-close'),
  hide: () => ipcRenderer.invoke('wchat-hide'),
  send: input => ipcRenderer.invoke('wchat-send', input),
  list: () => ipcRenderer.invoke('wchat-list'),
  get: id => ipcRenderer.invoke('wchat-get', String(id)),
  repair: ids => ipcRenderer.invoke('wchat-repair', ids),
  task: id => ipcRenderer.invoke('wchat-task', String(id)),
  service: () => ipcRenderer.invoke('wchat-service'),
  open: page => ipcRenderer.invoke('wchat-open', String(page || '')),
  on: (name, callback) => { if (['wchat-show', 'wchat-hide', 'wchat-place', 'wchat-note', 'wchat-phase'].includes(name)) ipcRenderer.on(name, (_event, data) => callback(data)); }
});
