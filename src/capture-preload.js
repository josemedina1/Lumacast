const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lumaCapture', {
  get: () => ipcRenderer.invoke('capture-get'),
  copy: bytes => ipcRenderer.invoke('capture-copy', bytes),
  save: (format, bytes) => ipcRenderer.invoke('capture-save', format, bytes),
  record: area => ipcRenderer.invoke('capture-record', area),
  options: () => ipcRenderer.invoke('rec-options'),
  setOptions: change => ipcRenderer.invoke('rec-set', change),
  onOptions: callback => ipcRenderer.on('rec-options', (_event, options) => callback(options)),
  ready: () => ipcRenderer.invoke('capture-ready'),
  close: () => ipcRenderer.invoke('capture-close')
});
