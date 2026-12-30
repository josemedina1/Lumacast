// Puente de la ventana que ve el usuario al que se conectan (aviso y barra de control).
const { contextBridge, ipcRenderer } = require('electron');
const channel = 'remote-host';
contextBridge.exposeInMainWorld('remote', {
  ask: (command, value) => ipcRenderer.invoke(channel, command, value),
  tell: (command, value) => ipcRenderer.send(channel + '-tell', command, value),
  on: listener => ipcRenderer.on(channel + '-event', (_event, message) => listener(message))
});
