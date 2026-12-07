const { app, dialog, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { resolveMissingQueueUrls } = require('./resolve-queue-items');

function removeFileIfExists(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore filesystem errors if file is locked or already removed
  }
}

function readSavedFolder(settingsPath) {
  try {
    if (!fs.existsSync(settingsPath)) return null;
    const data = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    if (data?.downloadFolder && fs.existsSync(data.downloadFolder)) {
      return data.downloadFolder;
    }
  } catch {
    // Ignore malformed settings file
  }
  return null;
}

function writeSavedFolder(settingsPath, folderPath) {
  try {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(settingsPath, JSON.stringify({ downloadFolder: folderPath }, null, 2), 'utf8');
  } catch {
    // Ignore write errors
  }
}

function registerDownloadHandlers({ ipcMain, store, resolver, getMainWindow, sendToMain }) {
  const settingsPath = path.join(app.getPath('userData'), 'settings.json');
  let lastDownloadFolder = readSavedFolder(settingsPath);
  const activeDownloads = new Map();

  ipcMain.handle('download:get-folder', () => lastDownloadFolder);

  ipcMain.handle('download:choose-folder', async () => {
    const result = await dialog.showOpenDialog(getMainWindow(), {
      title: 'Select download folder',
      defaultPath: lastDownloadFolder || undefined,
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths.length) return null;
    lastDownloadFolder = result.filePaths[0];
    writeSavedFolder(settingsPath, lastDownloadFolder);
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

  ipcMain.handle('download:pause', (_event, ids) => {
    const targetIds = Array.isArray(ids) ? ids : [];
    for (const id of targetIds) {
      const entry = activeDownloads.get(id);
      if (!entry) continue;
      if (!entry.downloadItem.isPaused()) {
        entry.downloadItem.pause();
      }
      store.updateItem(id, { status: 'Paused', speedBytesPerSec: 0 }, { persist: false });
    }
    const queue = store.list();
    sendToMain('download:updated', queue);
    return queue;
  });

  ipcMain.handle('download:resume', (_event, ids) => {
    const targetIds = Array.isArray(ids) ? ids : [];
    for (const id of targetIds) {
      const entry = activeDownloads.get(id);
      if (!entry) continue;
      if (entry.downloadItem.canResume()) {
        entry.downloadItem.resume();
      }
      entry.resetSpeed();
      store.updateItem(id, { status: 'Downloading', speedBytesPerSec: 0 }, { persist: false });
    }
    const queue = store.list();
    sendToMain('download:updated', queue);
    return queue;
  });

  ipcMain.handle('download:pause-all', () => {
    for (const [id, entry] of activeDownloads.entries()) {
      if (!entry.downloadItem.isPaused()) {
        entry.downloadItem.pause();
      }
      store.updateItem(id, { status: 'Paused', speedBytesPerSec: 0 }, { persist: false });
    }
    const queue = store.list();
    sendToMain('download:updated', queue);
    return queue;
  });

  ipcMain.handle('download:stop-all', () => {
    for (const [id, entry] of activeDownloads.entries()) {
      entry.cancelledByStop = true;
      entry.downloadItem.cancel();
      store.updateItem(id, { status: 'Stopped', speedBytesPerSec: 0 });
    }
    for (const item of store.list()) {
      if (item.status === 'Downloading' || item.status === 'Paused') {
        store.updateItem(item.id, { status: 'Stopped', speedBytesPerSec: 0 });
      }
    }
    const queue = store.list();
    sendToMain('download:updated', queue);
    return queue;
  });

  ipcMain.handle('download:delete', (_event, ids) => {
    const targetIds = Array.isArray(ids) ? ids : [];
    const currentItems = store.list();
    for (const id of targetIds) {
      const entry = activeDownloads.get(id);
      if (entry) {
        entry.deleted = true;
        entry.downloadItem.cancel();
        activeDownloads.delete(id);
      }
      const item = currentItems.find((q) => q.id === id);
      if (item?.savePath) {
        removeFileIfExists(item.savePath);
        removeFileIfExists(`${item.savePath}.crdownload`);
      }
    }
    const queue = store.remove(targetIds);
    sendToMain('download:updated', queue);
    return queue;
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
    writeSavedFolder(settingsPath, lastDownloadFolder);

    const pendingDownloads = [];
    for (const item of readyToDownload) {
      store.updateItem(
        item.id,
        {
          status: 'Downloading',
          progress: 0,
          receivedBytes: 0,
          totalBytes: 0,
          speedBytesPerSec: 0,
          downloadFolder: targetFolder
        },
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
      let lastSpeedBytes = downloadItem.getReceivedBytes();
      let lastSpeedTime = Date.now();
      let smoothedSpeed = 0;

      const activeEntry = {
        downloadItem,
        cancelledByStop: false,
        deleted: false,
        resetSpeed: () => {
          lastSpeedBytes = downloadItem.getReceivedBytes();
          lastSpeedTime = Date.now();
          smoothedSpeed = 0;
        }
      };
      activeDownloads.set(match.id, activeEntry);

      downloadItem.on('updated', (_ev, state) => {
        if (activeEntry.deleted || activeEntry.cancelledByStop) return;
        if (downloadItem.isPaused()) {
          store.updateItem(match.id, { status: 'Paused', speedBytesPerSec: 0 }, { persist: false });
          sendToMain('download:updated', store.list());
          return;
        }
        if (state !== 'progressing') return;
        const now = Date.now();
        if (now - lastEmit < 250) return;

        const total = downloadItem.getTotalBytes();
        const received = downloadItem.getReceivedBytes();
        const deltaBytes = Math.max(0, received - lastSpeedBytes);
        const deltaSec = Math.max(0.05, (now - lastSpeedTime) / 1000);
        const instantSpeed = deltaBytes / deltaSec;
        smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.6 + instantSpeed * 0.4 : instantSpeed;

        lastEmit = now;
        lastSpeedBytes = received;
        lastSpeedTime = now;

        const progress = total > 0 ? Math.round((received / total) * 100) : null;
        store.updateItem(
          match.id,
          {
            status: 'Downloading',
            progress,
            receivedBytes: received,
            totalBytes: total,
            speedBytesPerSec: Math.round(smoothedSpeed)
          },
          { persist: false }
        );
        sendToMain('download:updated', store.list());
      });

      downloadItem.once('done', (_ev, state) => {
        activeDownloads.delete(match.id);
        if (activeEntry.deleted) {
          if (pendingDownloads.every((entry) => entry.claimed)) cleanup();
          return;
        }
        const finalStatus = activeEntry.cancelledByStop
          ? 'Stopped'
          : state === 'completed'
            ? 'Complete'
            : 'Failed';
        store.updateItem(match.id, {
          status: finalStatus,
          progress: state === 'completed' ? 100 : null,
          receivedBytes: downloadItem.getReceivedBytes(),
          totalBytes: downloadItem.getTotalBytes(),
          speedBytesPerSec: 0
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
