const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cistekDesktop', {
  isDesktop: true,
  platform: process.platform,
  notifyNative: (opts) => {
    ipcRenderer.send('cistek-notify', opts);
  },
  openExternal: (url) => ipcRenderer.invoke('cistek-open-external', url),
  getInfo: () => ipcRenderer.invoke('cistek-get-info'),
  retryBoot: () => {
    ipcRenderer.send('cistek-retry-boot');
  },
});
