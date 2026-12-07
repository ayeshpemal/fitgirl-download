const { dialog, shell } = require('electron');
const fs = require('node:fs');
const { extractLinks } = require('../services/extractor');
const { resolveMissingQueueUrls } = require('./resolve-queue-items');

function registerQueueHandlers({ ipcMain, store, resolver, getMainWindow, sendToMain }) {
  ipcMain.handle('links:fetch', async (_event, { url, domain, excludedKeywords }) =>
    extractLinks(url, excludedKeywords, domain)
  );

  ipcMain.handle('links:save-txt', async (_event, items) => {
    const targetIds = new Set((Array.isArray(items) ? items : []).map((item) => item?.id).filter(Boolean));
    if (!targetIds.size) {
      return { saved: false, noResolvedUrls: true, queue: store.list() };
    }

    const resolvedItems = await resolveMissingQueueUrls({ store, resolver, sendToMain, targetIds });
    const finalUrls = resolvedItems.map((item) => item.finalUrl).filter(Boolean);
    if (!finalUrls.length) {
      return { saved: false, noResolvedUrls: true, queue: store.list() };
    }

    const result = await dialog.showSaveDialog(getMainWindow(), {
      title: 'Save final download links',
      defaultPath: 'download-links.txt',
      filters: [{ name: 'Text files', extensions: ['txt'] }]
    });
    if (result.canceled || !result.filePath) {
      return { saved: false, queue: store.list() };
    }
    const content = finalUrls.join('\n') + '\n';
    fs.writeFileSync(result.filePath, content, 'utf8');
    return {
      saved: true,
      filePath: result.filePath,
      count: finalUrls.length,
      total: resolvedItems.length,
      queue: store.list()
    };
  });

  ipcMain.handle('dialog:confirm', async (_event, { title, message, confirmLabel = 'OK', cancelLabel = 'Cancel' }) => {
    const result = await dialog.showMessageBox(getMainWindow(), {
      type: 'question',
      buttons: [cancelLabel, confirmLabel],
      defaultId: 0,
      cancelId: 0,
      title: title || 'Confirm',
      message: message || 'Are you sure?'
    });
    return result.response === 1;
  });

  ipcMain.handle('queue:list', () => store.list());
  ipcMain.handle('queue:add', (_event, items) => store.add(items));
  ipcMain.handle('queue:update-status', (_event, id, status) => store.updateStatus(id, status));
  ipcMain.handle('queue:remove', (_event, ids) => store.remove(ids));
  ipcMain.handle('queue:clear', () => store.clear());

  ipcMain.handle('browser:open', async (_event, urls) => {
    for (const value of urls) {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) {
        throw new Error('Only HTTP(S) pages can be opened.');
      }
      await shell.openExternal(url.toString());
    }
  });
}

module.exports = { registerQueueHandlers };

