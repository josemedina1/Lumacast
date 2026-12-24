const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('lumaDock', {
  get: () => ipcRenderer.invoke('dock-get'),
  open: id => ipcRenderer.invoke('dock-open', String(id)),
  menu: id => ipcRenderer.invoke('dock-menu', String(id)),
  addMenu: () => ipcRenderer.invoke('dock-add-menu'),
  move: (id, index) => ipcRenderer.invoke('dock-move', String(id), Number(index)),
  // Archivos soltados sobre el dock: su ruta real (solo la de archivos que el usuario arrastró).
  drop: files => ipcRenderer.invoke('dock-drop', [...files].map(file => webUtils.getPathForFile(file)).filter(Boolean)),
  mouse: inside => ipcRenderer.invoke('dock-mouse', !!inside),
  onState: callback => ipcRenderer.on('dock-state', (_event, state) => callback(state))
});
