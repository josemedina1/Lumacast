const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lumaShout', {
  onHint: callback => ipcRenderer.on('shout-hint', (_event, data) => callback({ below: !!data?.below })),
  onText: callback => ipcRenderer.on('shout-text', (_event, data) => callback({ text: String(data?.text || ''), below: !!data?.below }))
});
