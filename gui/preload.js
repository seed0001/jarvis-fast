// What the page may ask of the window: Jarvis's token (to reach gui-link.js) and starting Jarvis.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jarvisHost', {
  token: () => ipcRenderer.invoke('jarvis:token'),
  startJarvis: () => ipcRenderer.invoke('jarvis:start'),
});
