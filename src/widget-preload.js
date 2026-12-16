const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lumaWidget', {
  state: () => ipcRenderer.invoke('widget-state'),
  expand: () => ipcRenderer.invoke('widget-expand'),
  collapse: () => ipcRenderer.invoke('widget-collapse'),
  command: name => ipcRenderer.invoke('widget-command', name),
  onData: callback => ipcRenderer.on('widget-data', (_event, data) => callback(data)),
  onClose: callback => ipcRenderer.on('widget-close', () => callback())
});
