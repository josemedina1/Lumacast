const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lumaWidget', {
  state: () => ipcRenderer.invoke('widget-state'),
  chat: () => ipcRenderer.invoke('widget-chat'),
  expand: set => ipcRenderer.invoke('widget-expand', set === 'tools' ? 'tools' : 'settings'),
  activity: () => ipcRenderer.invoke('widget-activity'),
  collapse: () => ipcRenderer.invoke('widget-collapse'),
  command: name => ipcRenderer.invoke('widget-command', name),
  dragStart: offset => ipcRenderer.invoke('widget-drag-start', offset),
  dragEnd: () => ipcRenderer.invoke('widget-drag-end'),
  dragTick: () => ipcRenderer.send('widget-drag-tick'),
  hint: on => ipcRenderer.invoke('widget-hint', !!on),
  onData: callback => ipcRenderer.on('widget-data', (_event, data) => callback(data)),
  onClose: callback => ipcRenderer.on('widget-close', () => callback())
});
