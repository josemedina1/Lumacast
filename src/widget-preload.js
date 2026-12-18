const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lumaWidget', {
  state: () => ipcRenderer.invoke('widget-state'),
  expand: () => ipcRenderer.invoke('widget-expand'),
  collapse: () => ipcRenderer.invoke('widget-collapse'),
  command: name => ipcRenderer.invoke('widget-command', name),
  dragStart: offset => ipcRenderer.invoke('widget-drag-start', offset),
  dragEnd: () => ipcRenderer.invoke('widget-drag-end'),
  dragTick: () => ipcRenderer.send('widget-drag-tick'),
  hint: on => ipcRenderer.invoke('widget-hint', !!on),
  onData: callback => ipcRenderer.on('widget-data', (_event, data) => callback(data)),
  onClose: callback => ipcRenderer.on('widget-close', () => callback())
});
