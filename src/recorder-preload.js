const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lumaRecorder', {
  options: () => ipcRenderer.invoke('rec-options'),
  setOptions: change => ipcRenderer.invoke('rec-set', change),
  onOptions: callback => ipcRenderer.on('rec-options', (_event, options) => callback(options)),
  menu: height => ipcRenderer.invoke('recorder-menu', height), onCamera: callback => ipcRenderer.on('recorder-camera-change', () => callback()),
  job: () => ipcRenderer.invoke('recorder-job'), camera: () => ipcRenderer.invoke('recorder-camera'), cameraFailed: () => ipcRenderer.invoke('recorder-camera-failed'),
  begin: format => ipcRenderer.invoke('recorder-begin', format), chunk: data => ipcRenderer.invoke('recorder-chunk', data), phase: phase => ipcRenderer.invoke('recorder-phase', phase),
  end: (seconds, problem) => ipcRenderer.invoke('recorder-end', seconds, problem), onStop: callback => ipcRenderer.on('recorder-stop', () => callback())
});
