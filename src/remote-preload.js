// Puente de las ventanas de conexión remota: la del técnico y la del usuario usan canales distintos.
const { contextBridge, ipcRenderer } = require('electron');
const channel = location.pathname.endsWith('/remote-host.html') ? 'remote-host' : 'remote-view';
contextBridge.exposeInMainWorld('remote', {
  ask: (command, value) => ipcRenderer.invoke(channel, command, value),
  tell: (command, value) => ipcRenderer.send(channel + '-tell', command, value),
  on: listener => ipcRenderer.on(channel + '-event', (_event, message) => listener(message))
});
