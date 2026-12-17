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
  downloadAndInstallUpdate: (opts) => ipcRenderer.invoke('cistek-install-update', opts),
  onUpdateProgress: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('cistek-update-progress', handler);
    return () => ipcRenderer.removeListener('cistek-update-progress', handler);
  },
  relaunchApp: () => ipcRenderer.invoke('cistek-relaunch'),
  discoverServers: (timeoutMs) => ipcRenderer.invoke('cistek-discover-servers', timeoutMs),
});
