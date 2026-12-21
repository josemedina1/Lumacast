const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lumaCapture', {
  get: () => ipcRenderer.invoke('capture-get'),
  copy: bytes => ipcRenderer.invoke('capture-copy', bytes),
  save: (format, bytes) => ipcRenderer.invoke('capture-save', format, bytes),
  close: () => ipcRenderer.invoke('capture-close')
});
