const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('marsikDesktop', {
  connect: url => ipcRenderer.invoke('server:connect',url),
  getMode: () => ipcRenderer.invoke('server:mode')
});
