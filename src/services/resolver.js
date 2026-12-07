const { BrowserWindow } = require('electron');
const { isVerificationChallenge, CHALLENGE_STATUSES } = require('./extractor');

const CLICK_DOWNLOAD_SCRIPT = `(() => {
  const candidates = [...document.querySelectorAll('a, button, input[type="button"], input[type="submit"], [role="button"], img')];
  const visible = candidates.filter((el) => {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  });

  const strongWord = /\\b(download|direct|get file|start download|continue|mirror)\\b/i;
  const imgDownloadWord = /(download|get[-_ ]?file|btn[-_ ]?dl|dl[-_ ]?btn|mirror)/i;
  const avoidWord = /\\b(premium|upgrade|register|sign up|login|advertisement|adblock|logo|banner|avatar|icon-close)\\b/i;

  let best = null;
  let bestScore = 0;

  for (const el of visible) {
    const childImgs = el.tagName === 'IMG' ? [el] : [...el.querySelectorAll('img')];
    const imgText = childImgs
      .map((img) => [img.alt || '', img.title || '', img.id || '', img.className || '', img.getAttribute('src') || ''].join(' '))
      .join(' ');

    const label = [
      el.innerText || el.value || '',
      el.getAttribute('aria-label') || '',
      el.getAttribute('title') || '',
      el.id || '',
      el.className || '',
      el.getAttribute('href') || '',
      imgText
    ].join(' ').trim();

    if (!label || avoidWord.test(label)) continue;

    let score = 0;
    if (el.hasAttribute('download')) score += 10;
    if (strongWord.test(label)) score += 6;
    if (/\\bdownload\\b/i.test(el.innerText || el.value || '')) score += 6;
    if (imgDownloadWord.test(imgText)) score += 6;
    if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') score += 2;
    if (el.tagName === 'IMG') {
      const style = window.getComputedStyle(el);
      if (el.onclick || el.getAttribute('onclick') || style.cursor === 'pointer' || el.closest('a, button, [role="button"]')) {
        score += 3;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }

  if (!best) return { clicked: false };
  const clickTarget = best.tagName === 'IMG' ? (best.closest('a, button, [role="button"]') || best) : best;
  clickTarget.scrollIntoView({ block: 'center' });
  clickTarget.click();
  return {
    clicked: true,
    text: (clickTarget.innerText || clickTarget.value || best.getAttribute('alt') || clickTarget.getAttribute('aria-label') || '').trim().slice(0, 80),
    href: clickTarget.getAttribute('href') || null
  };
})()`;

class LinkResolver {
  constructor({ getParentWindow, onProgress, onNeedsVerification, onVerificationCleared, onItemResolved }) {
    this.getParentWindow = getParentWindow;
    this.onProgress = onProgress;
    this.onNeedsVerification = onNeedsVerification;
    this.onVerificationCleared = onVerificationCleared;
    this.onItemResolved = onItemResolved;
    this.running = false;
    this.cancelled = false;
    this.activeWindow = null;
    this.manualWaiter = null;
  }

  isRunning() {
    return this.running;
  }

  cancel() {
    this.cancelled = true;
    if (this.manualWaiter) {
      this.manualWaiter.resolve({ action: 'cancel' });
      this.manualWaiter = null;
    }
    this.closeActiveWindow();
  }

  continueManual() {
    if (this.manualWaiter) {
      this.manualWaiter.resolve({ action: 'continue' });
      this.manualWaiter = null;
    }
  }

  skipCurrent() {
    if (this.manualWaiter) {
      this.manualWaiter.resolve({ action: 'skip' });
      this.manualWaiter = null;
    }
  }

  closeActiveWindow() {
    if (this.activeWindow && !this.activeWindow.isDestroyed()) {
      this.activeWindow.close();
    }
    this.activeWindow = null;
  }

  async resolveAll(items) {
    if (this.running) throw new Error('Resolution is already in progress.');
    this.running = true;
    this.cancelled = false;
    const results = [];

    try {
      for (let index = 0; index < items.length; index += 1) {
        if (this.cancelled) break;
        const item = items[index];
        this.onProgress({
          current: index + 1,
          total: items.length,
          url: item.url,
          status: 'Resolving'
        });

        const resolved = await this.resolveSingle(item);
        results.push(resolved);
        this.onItemResolved(resolved);
      }
      return results;
    } finally {
      this.running = false;
      this.closeActiveWindow();
    }
  }

  async resolveSingle(item) {
    const parent = this.getParentWindow();
    const win = new BrowserWindow({
      width: 1020,
      height: 760,
      show: false,
      parent: parent && !parent.isDestroyed() ? parent : undefined,
      title: `Resolve download — ${item.text || item.url}`,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false
      }
    });
    this.activeWindow = win;

    let capturedDownload = null;
    let downloadResolve = null;
    let lastHttpStatus = 200;
    let loadError = null;

    const waitForDownload = (timeoutMs) => new Promise((resolve) => {
      if (capturedDownload) {
        resolve(capturedDownload);
        return;
      }
      const timer = setTimeout(() => {
        if (downloadResolve === onCaptured) downloadResolve = null;
        resolve(null);
      }, timeoutMs);
      const onCaptured = (payload) => {
        clearTimeout(timer);
        downloadResolve = null;
        resolve(payload);
      };
      downloadResolve = onCaptured;
    });

    const onWillDownload = (_event, downloadItem, webContents) => {
      if (webContents !== win.webContents) return;
      downloadItem.cancel();
      const payload = {
        url: downloadItem.getURL(),
        filename: downloadItem.getFilename()
      };
      capturedDownload = payload;
      if (downloadResolve) downloadResolve(payload);
      if (this.manualWaiter) {
        this.manualWaiter.resolve({ action: 'captured', payload });
        this.manualWaiter = null;
      }
    };

    const winSession = win.webContents.session;
    const winContentsId = win.webContents.id;

    const onMainFrameCompleted = (details) => {
      if (details.webContentsId === winContentsId && details.resourceType === 'mainFrame') {
        lastHttpStatus = details.statusCode || 200;
        if (lastHttpStatus < 400) loadError = null;
      }
    };

    const cleanupListeners = () => {
      winSession.removeListener('will-download', onWillDownload);
      winSession.webRequest.onCompleted(null);
    };

    winSession.on('will-download', onWillDownload);
    winSession.webRequest.onCompleted(
      { urls: ['http://*/*', 'https://*/*'] },
      onMainFrameCompleted
    );
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('did-navigate', (_event, _url, httpResponseCode) => {
      if (httpResponseCode) lastHttpStatus = httpResponseCode;
      if (!httpResponseCode || httpResponseCode < 400) loadError = null;
    });
    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return; // Ignore subframe/ad failures and ERR_ABORTED
      loadError = errorDescription || `Load failed (${errorCode})`;
    });
    win.on('closed', () => {
      cleanupListeners();
      if (this.activeWindow === win) this.activeWindow = null;
      if (this.manualWaiter) {
        this.manualWaiter.resolve({ action: 'skip' });
        this.manualWaiter = null;
      }
    });

    try {
      await win.loadURL(item.url).catch((err) => {
        if (!capturedDownload && err.code !== 'ERR_ABORTED' && !/ERR_ABORTED/.test(err.message || '')) {
          loadError = err.message;
        }
      });

      if (capturedDownload) {
        return { ...item, finalUrl: capturedDownload.url, filename: capturedDownload.filename, resolved: true };
      }

      const html = await win.webContents.executeJavaScript('document.documentElement.outerHTML').catch(() => '');
      const hasChallengeStatus = Boolean(loadError) || CHALLENGE_STATUSES.has(lastHttpStatus);
      let needsChallenge = hasChallengeStatus;
      if (!needsChallenge && isVerificationChallenge(html, lastHttpStatus)) {
        const hasButton = await win.webContents.executeJavaScript(`(() => {
          const els = [...document.querySelectorAll('a, button, input[type="button"], input[type="submit"], [role="button"]')];
          return els.some((el) => /\\b(download|direct|get file|start download)\\b/i.test(el.innerText || el.value || ''));
        })()`).catch(() => false);
        needsChallenge = !hasButton;
      }

      if (needsChallenge) {
        const reason = loadError
          ? `Site not reachable (${loadError}).`
          : `Human verification detected (HTTP ${lastHttpStatus}).`;
        const manualResult = await this.promptUserInWindow(win, item, reason, {
          autoCloseOnVerified: true,
          getStatus: () => lastHttpStatus
        });
        if (manualResult.action === 'captured') {
          return { ...item, finalUrl: manualResult.payload.url, filename: manualResult.payload.filename, resolved: true };
        }
        if (manualResult.action !== 'continue') {
          return { ...item, resolved: false, resolveError: manualResult.action === 'cancel' ? 'Cancelled' : 'Skipped' };
        }
        if (!win.isDestroyed()) win.hide();
        if (this.onVerificationCleared) this.onVerificationCleared();
      }

      if (capturedDownload) {
        return { ...item, finalUrl: capturedDownload.url, filename: capturedDownload.filename, resolved: true };
      }

      const clickResult = await win.webContents.executeJavaScript(CLICK_DOWNLOAD_SCRIPT).catch(() => ({ clicked: false }));
      if (clickResult.clicked) {
        let downloaded = await waitForDownload(2000);
        if (!downloaded && !win.isDestroyed()) {
          // Wait briefly if the first click triggered a navigation, then click again.
          if (win.webContents.isLoading()) {
            await new Promise((r) => setTimeout(r, 1500));
          }
          if (!capturedDownload && !win.isDestroyed()) {
            await win.webContents.executeJavaScript(CLICK_DOWNLOAD_SCRIPT).catch(() => ({ clicked: false }));
            downloaded = await waitForDownload(5000);
          }
        }
        if (downloaded || capturedDownload) {
          const finalPayload = downloaded || capturedDownload;
          return { ...item, finalUrl: finalPayload.url, filename: finalPayload.filename, resolved: true };
        }
      }

      // If clicking did not immediately trigger a download, let the user finish any extra step/verification.
      const fallbackResult = await this.promptUserInWindow(
        win,
        item,
        clickResult.clicked
          ? 'Clicked the download button, but no download started yet. Complete any verification or click the download link in the window.'
          : 'Could not find a download button automatically. Click the download button in the window.'
      );
      if (fallbackResult.action === 'captured') {
        return { ...item, finalUrl: fallbackResult.payload.url, filename: fallbackResult.payload.filename, resolved: true };
      }
      if (fallbackResult.action === 'continue') {
        const currentUrl = win.webContents.getURL();
        if (currentUrl && currentUrl !== item.url) {
          return { ...item, finalUrl: currentUrl, resolved: true };
        }
      }
      return { ...item, resolved: false, resolveError: 'No final download URL captured' };
    } finally {
      if (!win.isDestroyed()) win.close();
    }
  }

  promptUserInWindow(win, item, reason, options = {}) {
    if (this.cancelled || win.isDestroyed()) return Promise.resolve({ action: 'cancel' });
    win.show();
    win.focus();
    this.onNeedsVerification({
      url: win.webContents.getURL() || item.url,
      text: item.text || item.url,
      reason
    });
    return new Promise((resolve) => {
      let pollTimer = null;
      const finish = (result) => {
        if (pollTimer) clearInterval(pollTimer);
        if (this.manualWaiter === waiter) this.manualWaiter = null;
        resolve(result);
      };
      const waiter = { resolve: finish };
      this.manualWaiter = waiter;

      if (options.autoCloseOnVerified) {
        let checking = false;
        pollTimer = setInterval(async () => {
          if (checking || this.cancelled || win.isDestroyed() || this.manualWaiter !== waiter) return;
          checking = true;
          try {
            const status = options.getStatus ? options.getStatus() : 200;
            if (CHALLENGE_STATUSES.has(status)) return;
            const html = await win.webContents.executeJavaScript('document.documentElement ? document.documentElement.outerHTML : ""').catch(() => '');
            if (!html || html.length < 100) return;
            if (!isVerificationChallenge(html, status)) {
              finish({ action: 'continue' });
            }
          } finally {
            checking = false;
          }
        }, 900);
      }
    });
  }
}

module.exports = { LinkResolver };

