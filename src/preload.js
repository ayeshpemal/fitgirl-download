const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('linkQueue', {
  fetchLinks: (payload) => ipcRenderer.invoke('links:fetch', payload),
  openVerification: (url) => ipcRenderer.invoke('verify:open', url),
  extractFromVerification: (payload) => ipcRenderer.invoke('verify:extract', payload),
  cancelVerification: () => ipcRenderer.invoke('verify:cancel'),
  onVerificationClosed: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('verify:closed', listener);
    return () => ipcRenderer.removeListener('verify:closed', listener);
  },
  onVerificationDownloadCaptured: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('verify:download-captured', listener);
    return () => ipcRenderer.removeListener('verify:download-captured', listener);
  },
  onVerificationVerified: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('verify:verified', listener);
    return () => ipcRenderer.removeListener('verify:verified', listener);
  },
  startResolve: (items) => ipcRenderer.invoke('resolve:start', items),
  continueResolve: () => ipcRenderer.invoke('resolve:continue'),
  skipResolve: () => ipcRenderer.invoke('resolve:skip'),
  cancelResolve: () => ipcRenderer.invoke('resolve:cancel'),
  onResolveProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('resolve:progress', listener);
    return () => ipcRenderer.removeListener('resolve:progress', listener);
  },
  onResolveNeedsVerification: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('resolve:needs-verification', listener);
    return () => ipcRenderer.removeListener('resolve:needs-verification', listener);
  },
  onResolveVerificationCleared: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('resolve:verification-cleared', listener);
    return () => ipcRenderer.removeListener('resolve:verification-cleared', listener);
  },
  onResolveItemResolved: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('resolve:item-resolved', listener);
    return () => ipcRenderer.removeListener('resolve:item-resolved', listener);
  },
  getDownloadFolder: () => ipcRenderer.invoke('download:get-folder'),
  chooseDownloadFolder: () => ipcRenderer.invoke('download:choose-folder'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  openFolder: (folderPath) => ipcRenderer.invoke('shell:open-folder', folderPath),
  showItemInFolder: (filePath) => ipcRenderer.invoke('shell:show-item', filePath),
  downloadDirect: (payload) => ipcRenderer.invoke('download:direct', payload),
  pauseDownloads: (ids) => ipcRenderer.invoke('download:pause', ids),
  pauseAllDownloads: () => ipcRenderer.invoke('download:pause-all'),
  resumeDownloads: (ids) => ipcRenderer.invoke('download:resume', ids),
  stopAllDownloads: () => ipcRenderer.invoke('download:stop-all'),
  deleteDownloads: (ids) => ipcRenderer.invoke('download:delete', ids),
  onDownloadUpdated: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('download:updated', listener);
    return () => ipcRenderer.removeListener('download:updated', listener);
  },
  saveLinksTxt: (items) => ipcRenderer.invoke('links:save-txt', items),
  confirm: (options) => ipcRenderer.invoke('dialog:confirm', options),
  listQueue: () => ipcRenderer.invoke('queue:list'),
  addToQueue: (items) => ipcRenderer.invoke('queue:add', items),
  updateStatus: (id, status) => ipcRenderer.invoke('queue:update-status', id, status),
  removeFromQueue: (ids) => ipcRenderer.invoke('queue:remove', ids),
  clearQueue: () => ipcRenderer.invoke('queue:clear'),
  openInBrowser: (urls) => ipcRenderer.invoke('browser:open', urls),
  syncTheme: (payload) => ipcRenderer.invoke('theme:sync', payload),
  confirmAppClose: () => ipcRenderer.invoke('app:confirm-close'),
  onConfirmClose: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('app:confirm-close', listener);
    return () => ipcRenderer.removeListener('app:confirm-close', listener);
  }
});
