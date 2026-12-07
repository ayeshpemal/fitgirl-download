const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const { DownloadStore } = require('./services/download-store');
const { LinkResolver } = require('./services/resolver');
const { registerVerificationHandlers } = require('./ipc/verification');
const { registerDownloadHandlers } = require('./ipc/downloads');
const { registerQueueHandlers } = require('./ipc/queue');

let mainWindow = null;

function sendToMain(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 900,
    minHeight: 620,
    autoHideMenuBar: true,
    backgroundColor: '#0e131d',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  const store = new DownloadStore(path.join(app.getPath('userData'), 'queue.json'));
  const getMainWindow = () => mainWindow;

  const resolver = new LinkResolver({
    getParentWindow: getMainWindow,
    onProgress: (payload) => sendToMain('resolve:progress', payload),
    onNeedsVerification: (payload) => sendToMain('resolve:needs-verification', payload),
    onVerificationCleared: () => sendToMain('resolve:verification-cleared'),
    onItemResolved: (payload) => sendToMain('resolve:item-resolved', payload)
  });

  ipcMain.handle('resolve:start', async (_event, items) => resolver.resolveAll(items));
  ipcMain.handle('resolve:continue', () => resolver.continueManual());
  ipcMain.handle('resolve:skip', () => resolver.skipCurrent());
  ipcMain.handle('resolve:cancel', () => resolver.cancel());

  registerQueueHandlers({ ipcMain, store, resolver, getMainWindow, sendToMain });
  registerVerificationHandlers({ ipcMain, getMainWindow, sendToMain });
  registerDownloadHandlers({ ipcMain, store, resolver, getMainWindow, sendToMain });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
