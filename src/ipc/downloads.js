const { dialog, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { resolveMissingQueueUrls } = require('./resolve-queue-items');

function registerDownloadHandlers({ ipcMain, store, resolver, getMainWindow, sendToMain }) {
  let lastDownloadFolder = null;

  ipcMain.handle('download:get-folder', () => lastDownloadFolder);

  ipcMain.handle('download:choose-folder', async () => {
    const result = await dialog.showOpenDialog(getMainWindow(), {
      title: 'Select download folder',
      defaultPath: lastDownloadFolder || undefined,
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths.length) return null;
    lastDownloadFolder = result.filePaths[0];
    return lastDownloadFolder;
  });

  ipcMain.handle('shell:open-folder', async (_event, folderPath) => {
    const target = folderPath || lastDownloadFolder;
    if (target) await shell.openPath(target);
  });

  ipcMain.handle('shell:show-item', (_event, filePath) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
      return true;
    }
    return false;
  });

  ipcMain.handle('download:direct', async (_event, { items, folderPath }) => {
    const targetIds = new Set(items.map((item) => item.id));
    const resolvedItems = await resolveMissingQueueUrls({ store, resolver, sendToMain, targetIds });
    const readyToDownload = resolvedItems.filter((item) => item.finalUrl && item.status !== 'Failed');

    if (!readyToDownload.length) {
      return { cancelled: false, noResolvedUrls: true, queue: store.list() };
    }

    let targetFolder = folderPath || lastDownloadFolder;
    if (!targetFolder) {
      const picked = await dialog.showOpenDialog(getMainWindow(), {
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
      store.updateItem(
        item.id,
        { status: 'Downloading', progress: 0, receivedBytes: 0, totalBytes: 0, downloadFolder: targetFolder },
        { persist: false }
      );
      pendingDownloads.push({ id: item.id, url: item.finalUrl, claimed: false });
    }
    sendToMain('download:updated', store.list());

    let cleanupTimer = null;
    const cleanup = () => {
      if (cleanupTimer) {
        clearTimeout(cleanupTimer);
        cleanupTimer = null;
      }
      session.defaultSession.removeListener('will-download', onWillDownload);
    };

    const onWillDownload = (_event, downloadItem) => {
      const chain = [downloadItem.getURL(), ...(downloadItem.getURLChain ? downloadItem.getURLChain() : [])];
      const match = pendingDownloads.find((entry) => !entry.claimed && chain.includes(entry.url));
      if (!match) return;
      match.claimed = true;

      const filename = path.basename(downloadItem.getFilename() || `download-${match.id}`);
      const savePath = path.join(targetFolder, filename);
      downloadItem.setSavePath(savePath);
      store.updateItem(match.id, { filename, savePath });

      let lastEmit = 0;
      downloadItem.on('updated', (_ev, state) => {
        if (state !== 'progressing') return;
        const now = Date.now();
        if (now - lastEmit < 200) return;
        lastEmit = now;
        const total = downloadItem.getTotalBytes();
        const received = downloadItem.getReceivedBytes();
        const progress = total > 0 ? Math.round((received / total) * 100) : null;
        store.updateItem(match.id, { status: 'Downloading', progress, receivedBytes: received, totalBytes: total }, { persist: false });
        sendToMain('download:updated', store.list());
      });

      downloadItem.once('done', (_ev, state) => {
        const finalStatus = state === 'completed' ? 'Complete' : 'Failed';
        store.updateItem(match.id, {
          status: finalStatus,
          progress: state === 'completed' ? 100 : null,
          receivedBytes: downloadItem.getReceivedBytes(),
          totalBytes: downloadItem.getTotalBytes()
        });
        sendToMain('download:updated', store.list());
        if (pendingDownloads.every((entry) => entry.claimed)) cleanup();
      });
    };

    session.defaultSession.on('will-download', onWillDownload);
    cleanupTimer = setTimeout(cleanup, 60000);
    const mainWindow = getMainWindow();
    for (const entry of pendingDownloads) {
      mainWindow.webContents.downloadURL(entry.url);
    }

    return { cancelled: false, folderPath: targetFolder, queue: store.list() };
  });
}

module.exports = { registerDownloadHandlers };

