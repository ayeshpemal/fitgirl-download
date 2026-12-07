const { app, BrowserWindow, dialog, ipcMain, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { extractLinks, extractLinksFromHtml, buildDirectFileResult } = require('./services/extractor');
const { DownloadStore } = require('./services/download-store');
const { LinkResolver } = require('./services/resolver');

let store;
let mainWindow;
let verificationState = null;
let resolver = null;
let lastDownloadFolder = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

function closeVerificationWindow() {
  if (verificationState && !verificationState.window.isDestroyed()) {
    verificationState.window.close();
  }
  verificationState = null;
}

app.whenReady().then(() => {
  store = new DownloadStore(path.join(app.getPath('userData'), 'queue.json'));
  ipcMain.handle('links:fetch', async (_event, { url, domain, excludedKeywords }) =>
    extractLinks(url, excludedKeywords, domain)
  );

  ipcMain.handle('verify:open', async (_event, targetUrl) => {
    const parsed = new URL(targetUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('Only HTTP(S) pages can be opened.');
    }
    closeVerificationWindow();

    const verifyWindow = new BrowserWindow({
      width: 1020,
      height: 760,
      parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
      title: 'Complete human verification — Link Queue',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    const state = {
      window: verifyWindow,
      targetUrl: parsed.toString(),
      capturedDownload: null
    };
    verificationState = state;

    const onWillDownload = (_event, item, webContents) => {
      if (webContents !== verifyWindow.webContents) return;
      item.cancel();
      state.capturedDownload = {
        url: item.getURL(),
        filename: item.getFilename()
      };
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('verify:download-captured', state.capturedDownload);
      }
    };

    const verifySession = verifyWindow.webContents.session;
    verifySession.on('will-download', onWillDownload);
    verifyWindow.on('closed', () => {
      verifySession.removeListener('will-download', onWillDownload);
      if (verificationState === state) verificationState = null;
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('verify:closed');
      }
    });

    await verifyWindow.loadURL(state.targetUrl);
    return { opened: true, url: state.targetUrl };
  });

  ipcMain.handle('verify:extract', async (_event, { domain, excludedKeywords, isMainPage }) => {
    if (!verificationState || verificationState.window.isDestroyed()) {
      throw new Error('Verification window is closed. Open it again to continue.');
    }
    const { window: verifyWindow, targetUrl, capturedDownload } = verificationState;
    if (capturedDownload) {
      const links = buildDirectFileResult({
        url: capturedDownload.url,
        text: capturedDownload.filename,
        sourceUrl: targetUrl,
        excludedKeywords,
        domain
      });
      closeVerificationWindow();
      return { links, blockedPages: [], mainPageBlocked: false };
    }

    const pageUrl = verifyWindow.webContents.getURL() || targetUrl;
    const html = await verifyWindow.webContents.executeJavaScript('document.documentElement.outerHTML');
    closeVerificationWindow();
    return extractLinksFromHtml({ html, pageUrl, excludedKeywords, domain, isMainPage });
  });

  ipcMain.handle('verify:cancel', () => {
    closeVerificationWindow();
  });

  resolver = new LinkResolver({
    getParentWindow: () => mainWindow,
    onProgress: (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('resolve:progress', payload);
      }
    },
    onNeedsVerification: (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('resolve:needs-verification', payload);
      }
    },
    onVerificationCleared: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('resolve:verification-cleared');
      }
    },
    onItemResolved: (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('resolve:item-resolved', payload);
      }
    }
  });

  ipcMain.handle('resolve:start', async (_event, items) => resolver.resolveAll(items));
  ipcMain.handle('resolve:continue', () => resolver.continueManual());
  ipcMain.handle('resolve:skip', () => resolver.skipCurrent());
  ipcMain.handle('resolve:cancel', () => resolver.cancel());

  ipcMain.handle('download:choose-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select download folder',
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths.length) return null;
    lastDownloadFolder = result.filePaths[0];
    return lastDownloadFolder;
  });

  ipcMain.handle('download:direct', async (_event, { items, folderPath }) => {
    const targetIds = new Set(items.map((item) => item.id));
    const currentItems = store.list().filter((item) => targetIds.has(item.id));
    const unresolved = currentItems.filter((item) => !item.finalUrl);

    if (unresolved.length > 0) {
      for (const item of unresolved) {
        store.updateItem(item.id, { status: 'Resolving', resolveError: null });
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('download:updated', store.list());
      }

      const resolvedResults = await resolver.resolveAll(unresolved);
      for (const result of resolvedResults) {
        if (result.resolved && result.finalUrl) {
          store.updateItem(result.id, {
            finalUrl: result.finalUrl,
            filename: result.filename || result.text,
            status: 'Ready',
            resolveError: null
          });
        } else {
          store.updateItem(result.id, {
            status: 'Failed',
            resolveError: result.resolveError || 'Could not resolve final URL'
          });
        }
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('download:updated', store.list());
      }
    }

    const readyToDownload = store
      .list()
      .filter((item) => targetIds.has(item.id) && item.finalUrl && item.status !== 'Failed');

    if (!readyToDownload.length) {
      return { cancelled: false, noResolvedUrls: true, queue: store.list() };
    }

    let targetFolder = folderPath || lastDownloadFolder;
    if (!targetFolder) {
      const picked = await dialog.showOpenDialog(mainWindow, {
        title: 'Select download folder',
        properties: ['openDirectory', 'createDirectory']
      });
      if (picked.canceled || !picked.filePaths.length) {
        return { cancelled: true, queue: store.list() };
      }
      targetFolder = picked.filePaths[0];
    }
    lastDownloadFolder = targetFolder;

    const pendingDownloads = [];
    for (const item of readyToDownload) {
      const targetUrl = item.finalUrl;
      store.updateItem(item.id, { status: 'Downloading', progress: 0, downloadFolder: targetFolder });
      pendingDownloads.push({ id: item.id, url: targetUrl, claimed: false });
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('download:updated', store.list());
    }

    const onWillDownload = (_event, downloadItem) => {
      const chain = [downloadItem.getURL(), ...(downloadItem.getURLChain ? downloadItem.getURLChain() : [])];
      const match = pendingDownloads.find((entry) => !entry.claimed && chain.includes(entry.url));
      if (!match) return;
      match.claimed = true;

      const filename = path.basename(downloadItem.getFilename() || `download-${match.id}`);
      const savePath = path.join(targetFolder, filename);
      downloadItem.setSavePath(savePath);
      store.updateItem(match.id, { filename, savePath });

      downloadItem.on('updated', (_ev, state) => {
        if (state !== 'progressing') return;
        const total = downloadItem.getTotalBytes();
        const received = downloadItem.getReceivedBytes();
        const progress = total > 0 ? Math.round((received / total) * 100) : null;
        store.updateItem(match.id, { status: 'Downloading', progress, receivedBytes: received, totalBytes: total });
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('download:updated', store.list());
        }
      });

      downloadItem.once('done', (_ev, state) => {
        const finalStatus = state === 'completed' ? 'Complete' : 'Failed';
        store.updateItem(match.id, {
          status: finalStatus,
          progress: state === 'completed' ? 100 : null
        });
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('download:updated', store.list());
        }
        if (pendingDownloads.every((entry) => entry.claimed)) {
          session.defaultSession.removeListener('will-download', onWillDownload);
        }
      });
    };

    session.defaultSession.on('will-download', onWillDownload);
    for (const entry of pendingDownloads) {
      mainWindow.webContents.downloadURL(entry.url);
    }

    return { cancelled: false, folderPath: targetFolder, queue: store.list() };
  });

  ipcMain.handle('links:save-txt', async (_event, urls) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Save final download links',
      defaultPath: 'download-links.txt',
      filters: [{ name: 'Text files', extensions: ['txt'] }]
    });
    if (result.canceled || !result.filePath) {
      return { saved: false };
    }
    const content = urls.filter(Boolean).join('\n') + '\n';
    fs.writeFileSync(result.filePath, content, 'utf8');
    return { saved: true, filePath: result.filePath, count: urls.length };
  });

  ipcMain.handle('queue:list', () => store.list());
  ipcMain.handle('queue:add', (_event, items) => store.add(items));
  ipcMain.handle('queue:update-status', (_event, id, status) => store.updateStatus(id, status));
  ipcMain.handle('queue:remove', (_event, ids) => store.remove(ids));
  ipcMain.handle('queue:clear', () => store.clear());
  ipcMain.handle('browser:open', async (_event, urls) => {
    for (const value of urls) {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only HTTP(S) pages can be opened.');
      await shell.openExternal(url.toString());
    }
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
