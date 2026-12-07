const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_SETTINGS = {
  downloadFolder: null,
  multiThreadEnabled: true,
  threadsPerDownload: 4,
  maxConcurrentDownloads: 3,
  speedLimitKBps: 0
};

function clampInt(value, min, max, fallback) {
  const num = Number.parseInt(value, 10);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function sanitizeSettings(raw = {}) {
  const downloadFolder = typeof raw.downloadFolder === 'string' && raw.downloadFolder && fs.existsSync(raw.downloadFolder)
    ? raw.downloadFolder
    : null;

  const speedNum = Number(raw.speedLimitKBps);
  const speedLimitKBps = Number.isFinite(speedNum) && speedNum > 0
    ? Math.round(speedNum)
    : 0;

  return {
    downloadFolder,
    multiThreadEnabled: raw.multiThreadEnabled !== undefined ? Boolean(raw.multiThreadEnabled) : DEFAULT_SETTINGS.multiThreadEnabled,
    threadsPerDownload: clampInt(raw.threadsPerDownload, 1, 16, DEFAULT_SETTINGS.threadsPerDownload),
    maxConcurrentDownloads: clampInt(raw.maxConcurrentDownloads, 1, 10, DEFAULT_SETTINGS.maxConcurrentDownloads),
    speedLimitKBps
  };
}

class SettingsStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.settings = this.read();
  }

  read() {
    try {
      if (!fs.existsSync(this.filePath)) {
        return { ...DEFAULT_SETTINGS };
      }
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return sanitizeSettings(parsed);
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  write(nextSettings) {
    this.settings = sanitizeSettings(nextSettings);
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.settings, null, 2), 'utf8');
    } catch {
      // Ignore filesystem write errors
    }
    return this.get();
  }

  get() {
    return { ...this.settings };
  }

  update(patch = {}) {
    const merged = { ...this.settings, ...patch };
    // Allow explicit null to clear downloadFolder if needed, while still validating existing paths
    if (patch.downloadFolder && typeof patch.downloadFolder === 'string') {
      merged.downloadFolder = patch.downloadFolder;
    }
    return this.write(merged);
  }
}

module.exports = { SettingsStore, DEFAULT_SETTINGS, sanitizeSettings };

