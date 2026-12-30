const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lumaShout', {
  onHint: callback => ipcRenderer.on('shout-hint', (_event, data) => callback({ below: !!data?.below })),
  onNotice: callback => ipcRenderer.on('shout-notice', (_event, data) => callback({ text: String(data?.text || ''), below: !!data?.below, tail: Number(data?.tail) || 0 })),
  click: () => ipcRenderer.invoke('shout-click'),
  onText: callback => ipcRenderer.on('shout-text', (_event, data) => callback({ text: String(data?.text || ''), below: !!data?.below }))
});
