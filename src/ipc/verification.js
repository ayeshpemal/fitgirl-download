const { BrowserWindow } = require('electron');
const {
  extractLinksFromHtml,
  buildDirectFileResult,
  isVerificationChallenge,
  CHALLENGE_STATUSES
} = require('../services/extractor');

function registerVerificationHandlers({ ipcMain, getMainWindow, sendToMain }) {
  let verificationState = null;

  function closeVerificationWindow() {
    if (verificationState && !verificationState.window.isDestroyed()) {
      verificationState.window.close();
    }
    verificationState = null;
  }

  ipcMain.handle('verify:open', async (_event, targetUrl) => {
    const parsed = new URL(targetUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('Only HTTP(S) pages can be opened.');
    }
    closeVerificationWindow();

    const mainWindow = getMainWindow();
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
      capturedDownload: null,
      verifiedNotified: false
    };
    verificationState = state;

    let lastHttpStatus = 200;
    let pollTimer = null;
    let checking = false;

    const notifyVerified = () => {
      if (state.verifiedNotified) return;
      state.verifiedNotified = true;
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      sendToMain('verify:verified');
    };

    const onWillDownload = (_event, item, webContents) => {
      if (webContents !== verifyWindow.webContents) return;
      item.cancel();
      state.capturedDownload = {
        url: item.getURL(),
        filename: item.getFilename()
      };
      sendToMain('verify:download-captured', state.capturedDownload);
      notifyVerified();
    };

    const verifySession = verifyWindow.webContents.session;
    const verifyContentsId = verifyWindow.webContents.id;

    const onMainFrameCompleted = (details) => {
      if (details.webContentsId === verifyContentsId && details.resourceType === 'mainFrame') {
        lastHttpStatus = details.statusCode || 200;
      }
    };

    verifySession.on('will-download', onWillDownload);
    verifySession.webRequest.onCompleted(
      { urls: ['http://*/*', 'https://*/*'] },
      onMainFrameCompleted
    );
    verifyWindow.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) lastHttpStatus = 200;
    });
    verifyWindow.webContents.on('did-navigate', (_event, _url, httpResponseCode) => {
      if (httpResponseCode) lastHttpStatus = httpResponseCode;
    });
    verifyWindow.on('closed', () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      verifySession.removeListener('will-download', onWillDownload);
      verifySession.webRequest.onCompleted(null);
      if (verificationState === state) verificationState = null;
      sendToMain('verify:closed');
    });

    pollTimer = setInterval(async () => {
      if (checking || state.verifiedNotified || verifyWindow.isDestroyed()) return;
      if (verifyWindow.webContents.isLoading()) return;
      if (state.capturedDownload) {
        notifyVerified();
        return;
      }
      if (CHALLENGE_STATUSES.has(lastHttpStatus)) return;
      checking = true;
      try {
        const html = await verifyWindow.webContents
          .executeJavaScript('document.documentElement ? document.documentElement.outerHTML : ""')
          .catch(() => '');
        if (!html || html.length < 100) return;
        if (!isVerificationChallenge(html, lastHttpStatus)) {
          notifyVerified();
        }
      } finally {
        checking = false;
      }
    }, 900);

    await verifyWindow.loadURL(state.targetUrl).catch(() => {});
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
}

module.exports = { registerVerificationHandlers };

