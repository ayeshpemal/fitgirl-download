const { app, dialog, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { resolveMissingQueueUrls } = require('./resolve-queue-items');
const { SettingsStore } = require('../services/settings-store');
const { TokenBucket, DownloadTask } = require('../services/downloader');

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

function registerDownloadHandlers({ ipcMain, store, resolver, getMainWindow, sendToMain }) {
  const settingsPath = path.join(app.getPath('userData'), 'settings.json');
  const settingsStore = new SettingsStore(settingsPath);
  const rateLimiter = new TokenBucket(settingsStore.get().speedLimitKBps * 1024);

  const activeDownloads = new Map(); // id -> { task }
  const pausedTasks = new Map(); // id -> { task }
  const queuedIds = [];

  function getRunningCount() {
    let count = 0;
    for (const entry of activeDownloads.values()) {
      if (!entry.task.paused && !entry.task.cancelled && !entry.task.completed) {
        count += 1;
      }
    }
    return count;
  }

  function startOrResumeItem(id) {
    const item = store.list().find((q) => q.id === id);
    if (!item) return;

    const pausedEntry = pausedTasks.get(id);
    if (pausedEntry) {
      pausedTasks.delete(id);
      activeDownloads.set(id, pausedEntry);
      store.updateItem(id, { status: 'Downloading', speedBytesPerSec: 0 }, { persist: false });
      pausedEntry.task.resume();
      return;
    }

    if (!item.finalUrl) {
      store.updateItem(id, { status: 'Failed', resolveError: 'Missing final download URL' });
      return;
    }

    const settings = settingsStore.get();
    const targetFolder = item.downloadFolder || settings.downloadFolder;
    if (!targetFolder) {
      store.updateItem(id, { status: 'Failed', resolveError: 'Missing download folder' });
      return;
    }

    const task = new DownloadTask({
      id: item.id,
      url: item.finalUrl,
      folderPath: targetFolder,
      preferredFilename: item.filename || null,
      threads: settings.threadsPerDownload,
      multiThreadEnabled: settings.multiThreadEnabled,
      rateLimiter,
      fetchFn: (...args) => session.defaultSession.fetch(...args),
      onProgress: (info) => {
        if (!activeDownloads.has(info.id)) return;
        store.updateItem(
          info.id,
          {
            status: 'Downloading',
            filename: info.filename || item.filename,
            savePath: info.savePath || item.savePath,
            progress: info.progress,
            receivedBytes: info.receivedBytes,
            totalBytes: info.totalBytes,
            speedBytesPerSec: info.speedBytesPerSec
          },
          { persist: false }
        );
        sendToMain('download:updated', store.list());
      },
      onDone: (info) => {
        activeDownloads.delete(info.id);
        pausedTasks.delete(info.id);
        store.updateItem(info.id, {
          status: info.status,
          filename: info.filename || item.filename,
          savePath: info.savePath || item.savePath,
          progress: info.status === 'Complete' ? 100 : info.progress,
          receivedBytes: info.receivedBytes,
          totalBytes: info.totalBytes,
          speedBytesPerSec: 0,
          resolveError: info.status === 'Failed' ? (info.error || 'Download failed') : null
        });
        sendToMain('download:updated', store.list());
        pumpQueue();
      }
    });

    activeDownloads.set(item.id, { task });
    store.updateItem(
      item.id,
      {
        status: 'Downloading',
        speedBytesPerSec: 0,
        resolveError: null
      },
      { persist: false }
    );
    task.start();
  }

  function pumpQueue() {
    const maxConcurrent = settingsStore.get().maxConcurrentDownloads;
    let startedAny = false;
    while (queuedIds.length > 0 && getRunningCount() < maxConcurrent) {
      const nextId = queuedIds.shift();
      if (!nextId || activeDownloads.has(nextId)) continue;
      startOrResumeItem(nextId);
      startedAny = true;
    }
    if (startedAny) {
      sendToMain('download:updated', store.list());
    }
  }

  ipcMain.handle('settings:get', () => settingsStore.get());

  ipcMain.handle('settings:update', (_event, patch) => {
    const next = settingsStore.update(patch);
    rateLimiter.setLimit(next.speedLimitKBps * 1024);
    pumpQueue();
    return next;
  });

  ipcMain.handle('download:get-folder', () => settingsStore.get().downloadFolder);

  ipcMain.handle('download:choose-folder', async () => {
    const currentFolder = settingsStore.get().downloadFolder;
    const result = await dialog.showOpenDialog(getMainWindow(), {
      title: 'Select download folder',
      defaultPath: currentFolder || undefined,
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths.length) return null;
    const next = settingsStore.update({ downloadFolder: result.filePaths[0] });
    return next.downloadFolder;
  });

  ipcMain.handle('shell:open-folder', async (_event, folderPath) => {
    const target = folderPath || settingsStore.get().downloadFolder;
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
      const qIdx = queuedIds.indexOf(id);
      if (qIdx !== -1) {
        queuedIds.splice(qIdx, 1);
        store.updateItem(id, { status: 'Paused', speedBytesPerSec: 0 }, { persist: false });
        continue;
      }
      const entry = activeDownloads.get(id);
      if (!entry) continue;
      entry.task.pause();
      activeDownloads.delete(id);
      pausedTasks.set(id, entry);
      store.updateItem(id, { status: 'Paused', speedBytesPerSec: 0 }, { persist: false });
    }
    pumpQueue();
    const queue = store.list();
    sendToMain('download:updated', queue);
    return queue;
  });

  ipcMain.handle('download:resume', (_event, ids) => {
    const targetIds = Array.isArray(ids) ? ids : [];
    const maxConcurrent = settingsStore.get().maxConcurrentDownloads;
    for (const id of targetIds) {
      if (activeDownloads.has(id)) continue;
      if (getRunningCount() < maxConcurrent) {
        startOrResumeItem(id);
      } else if (!queuedIds.includes(id)) {
        queuedIds.push(id);
        store.updateItem(id, { status: 'Queued', speedBytesPerSec: 0 }, { persist: false });
      }
    }
    const queue = store.list();
    sendToMain('download:updated', queue);
    return queue;
  });

  ipcMain.handle('download:pause-all', () => {
    while (queuedIds.length > 0) {
      const qId = queuedIds.shift();
      store.updateItem(qId, { status: 'Paused', speedBytesPerSec: 0 }, { persist: false });
    }
    for (const [id, entry] of activeDownloads.entries()) {
      entry.task.pause();
      activeDownloads.delete(id);
      pausedTasks.set(id, entry);
      store.updateItem(id, { status: 'Paused', speedBytesPerSec: 0 }, { persist: false });
    }
    const queue = store.list();
    sendToMain('download:updated', queue);
    return queue;
  });

  ipcMain.handle('download:stop-all', () => {
    queuedIds.length = 0;
    for (const [id, entry] of activeDownloads.entries()) {
      entry.task.cancel();
      activeDownloads.delete(id);
      store.updateItem(id, { status: 'Stopped', speedBytesPerSec: 0 });
    }
    for (const [id, entry] of pausedTasks.entries()) {
      entry.task.cancel();
      pausedTasks.delete(id);
      store.updateItem(id, { status: 'Stopped', speedBytesPerSec: 0 });
    }
    for (const item of store.list()) {
      if (item.status === 'Downloading' || item.status === 'Paused' || item.status === 'Queued') {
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
      const qIdx = queuedIds.indexOf(id);
      if (qIdx !== -1) queuedIds.splice(qIdx, 1);

      const entry = activeDownloads.get(id) || pausedTasks.get(id);
      if (entry) {
        entry.task.cancel();
        activeDownloads.delete(id);
        pausedTasks.delete(id);
      }
      const item = currentItems.find((q) => q.id === id);
      if (item?.savePath) {
        removeFileIfExists(item.savePath);
        removeFileIfExists(`${item.savePath}.part`);
        removeFileIfExists(`${item.savePath}.crdownload`);
      }
    }
    const queue = store.remove(targetIds);
    pumpQueue();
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

    let targetFolder = folderPath || settingsStore.get().downloadFolder;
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
    settingsStore.update({ downloadFolder: targetFolder });

    for (const item of readyToDownload) {
      if (activeDownloads.has(item.id) || queuedIds.includes(item.id)) continue;
      pausedTasks.delete(item.id);
      store.updateItem(
        item.id,
        {
          status: 'Queued',
          progress: 0,
          receivedBytes: 0,
          totalBytes: 0,
          speedBytesPerSec: 0,
          downloadFolder: targetFolder,
          resolveError: null
        },
        { persist: false }
      );
      queuedIds.push(item.id);
    }

    pumpQueue();
    const queue = store.list();
    sendToMain('download:updated', queue);

    return { cancelled: false, folderPath: targetFolder, queue };
  });
}

module.exports = { registerDownloadHandlers };
