const fs = require('node:fs');
const path = require('node:path');

function sleepAbortable(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

class TokenBucket {
  constructor(bytesPerSec = 0) {
    this.rate = Math.max(0, Number(bytesPerSec) || 0);
    this.capacity = this.getCapacity();
    this.tokens = this.capacity;
    this.lastRefill = Date.now();
  }

  getCapacity() {
    return this.rate > 0 ? Math.max(this.rate * 0.25, 64 * 1024) : 0;
  }

  setLimit(bytesPerSec) {
    this.rate = Math.max(0, Number(bytesPerSec) || 0);
    this.capacity = this.getCapacity();
    this.tokens = Math.min(this.tokens, this.capacity);
    this.lastRefill = Date.now();
  }

  refill() {
    const now = Date.now();
    const elapsedSec = Math.max(0, (now - this.lastRefill) / 1000);
    this.lastRefill = now;
    if (this.rate > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + elapsedSec * this.rate);
    }
  }

  async consume(bytes, signal) {
    if (this.rate <= 0 || bytes <= 0) return;

    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      this.refill();
      if (this.tokens >= bytes) {
        this.tokens -= bytes;
        return;
      }
      // If a single read chunk is larger than bucket capacity, wait until bucket has enough for at least capacity
      // and let tokens go temporarily negative so subsequent reads pace accurately.
      const needed = bytes - this.tokens;
      if (bytes > this.capacity && this.tokens >= this.capacity * 0.5) {
        this.tokens -= bytes;
        return;
      }
      const waitMs = Math.max(10, Math.ceil((needed / this.rate) * 1000));
      await sleepAbortable(Math.min(waitMs, 1000), signal);
    }
  }
}

function sanitizeFilename(name) {
  const cleaned = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim();
  return cleaned || 'download';
}

function parseContentDispositionFilename(headers) {
  const disposition = headers?.get?.('content-disposition') || '';
  const utf8Match = disposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return sanitizeFilename(decodeURIComponent(utf8Match[1].trim()));
    } catch {
      return sanitizeFilename(utf8Match[1].trim());
    }
  }
  const plainMatch = disposition.match(/filename\s*=\s*"?([^";]+)"?/i);
  if (plainMatch?.[1]) {
    return sanitizeFilename(plainMatch[1].trim());
  }
  return null;
}

function parseFilenameFromHeaders(headers, fallbackUrl) {
  const fromDisposition = parseContentDispositionFilename(headers);
  if (fromDisposition) return fromDisposition;
  try {
    const urlObj = new URL(fallbackUrl);
    const base = decodeURIComponent(path.basename(urlObj.pathname));
    if (base && base !== '/') return sanitizeFilename(base);
  } catch {
    // Ignore malformed URL
  }
  return 'download';
}

function resolveUniqueSavePath(folder, filename) {
  const safeName = sanitizeFilename(filename);
  const ext = path.extname(safeName);
  const stem = ext ? safeName.slice(0, -ext.length) : safeName;
  let candidate = path.join(folder, safeName);
  let counter = 1;
  while (fs.existsSync(candidate) || fs.existsSync(`${candidate}.part`)) {
    candidate = path.join(folder, `${stem} (${counter})${ext}`);
    counter += 1;
  }
  return candidate;
}

function parseContentRangeTotal(headerVal) {
  if (!headerVal) return 0;
  const match = String(headerVal).match(/\/(\d+)\s*$/);
  return match ? Number.parseInt(match[1], 10) || 0 : 0;
}

class DownloadTask {
  constructor({
    id,
    url,
    folderPath,
    preferredFilename = null,
    threads = 4,
    multiThreadEnabled = true,
    rateLimiter = null,
    fetchFn,
    onProgress,
    onDone
  }) {
    this.id = id;
    this.url = url;
    this.finalUrl = url;
    this.folderPath = folderPath;
    this.preferredFilename = preferredFilename;
    this.threads = Math.max(1, Number.parseInt(threads, 10) || 1);
    this.multiThreadEnabled = Boolean(multiThreadEnabled);
    this.rateLimiter = rateLimiter || new TokenBucket(0);
    this.fetchFn = fetchFn;
    this.onProgress = onProgress || (() => {});
    this.onDone = onDone || (() => {});

    this.savePath = null;
    this.partPath = null;
    this.filename = preferredFilename ? sanitizeFilename(preferredFilename) : null;
    this.totalBytes = 0;
    this.acceptRanges = false;
    this.chunks = null;

    this.paused = false;
    this.cancelled = false;
    this.completed = false;
    this.abortController = null;
    this.activePromise = null;

    this.lastEmit = 0;
    this.lastSpeedBytes = 0;
    this.lastSpeedTime = Date.now();
    this.smoothedSpeed = 0;
  }

  getReceivedBytes() {
    if (!this.chunks) return 0;
    return this.chunks.reduce((sum, c) => sum + c.downloaded, 0);
  }

  resetSpeed() {
    this.lastSpeedBytes = this.getReceivedBytes();
    this.lastSpeedTime = Date.now();
    this.smoothedSpeed = 0;
  }

  emitProgress(force = false) {
    if (this.cancelled || this.paused) return;
    const now = Date.now();
    if (!force && now - this.lastEmit < 250) return;

    const received = this.getReceivedBytes();
    const deltaBytes = Math.max(0, received - this.lastSpeedBytes);
    const deltaSec = Math.max(0.05, (now - this.lastSpeedTime) / 1000);
    const instantSpeed = deltaBytes / deltaSec;
    this.smoothedSpeed = this.smoothedSpeed > 0
      ? this.smoothedSpeed * 0.6 + instantSpeed * 0.4
      : instantSpeed;

    this.lastEmit = now;
    this.lastSpeedBytes = received;
    this.lastSpeedTime = now;

    const progress = this.totalBytes > 0
      ? Math.min(100, Math.round((received / this.totalBytes) * 100))
      : null;

    this.onProgress({
      id: this.id,
      filename: this.filename,
      savePath: this.savePath,
      receivedBytes: received,
      totalBytes: this.totalBytes,
      progress,
      speedBytesPerSec: Math.round(this.smoothedSpeed)
    });
  }

  async probe(signal) {
    let totalBytes = 0;
    let acceptRanges = false;
    let headerFilename = null;
    let resolvedUrl = this.url;

    try {
      const headRes = await this.fetchFn(this.url, {
        method: 'HEAD',
        redirect: 'follow',
        signal
      });
      if (headRes.url) resolvedUrl = headRes.url;
      if (headRes.ok) {
        const len = Number.parseInt(headRes.headers.get('content-length') || '0', 10);
        if (Number.isFinite(len) && len > 0) totalBytes = len;
        const ar = (headRes.headers.get('accept-ranges') || '').toLowerCase();
        acceptRanges = ar.includes('bytes');
        headerFilename = parseContentDispositionFilename(headRes.headers);
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      // Fall through to Range GET probe
    }

    if (!totalBytes || !acceptRanges) {
      try {
        const rangeRes = await this.fetchFn(resolvedUrl, {
          method: 'GET',
          headers: { Range: 'bytes=0-0' },
          redirect: 'follow',
          signal
        });
        if (rangeRes.url) resolvedUrl = rangeRes.url;
        if (rangeRes.status === 206) {
          acceptRanges = true;
          const crTotal = parseContentRangeTotal(rangeRes.headers.get('content-range'));
          if (crTotal > 0) totalBytes = crTotal;
          headerFilename = headerFilename || parseContentDispositionFilename(rangeRes.headers);
        } else if (rangeRes.ok) {
          const len = Number.parseInt(rangeRes.headers.get('content-length') || '0', 10);
          if (Number.isFinite(len) && len > 0) totalBytes = len;
          const ar = (rangeRes.headers.get('accept-ranges') || '').toLowerCase();
          if (ar.includes('bytes')) acceptRanges = true;
          headerFilename = headerFilename || parseContentDispositionFilename(rangeRes.headers);
        }
        await rangeRes.body?.cancel?.().catch(() => {});
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
      }
    }

    this.finalUrl = resolvedUrl;
    this.totalBytes = totalBytes;
    this.acceptRanges = acceptRanges;
    if (!this.filename) {
      this.filename = headerFilename || parseFilenameFromHeaders(null, resolvedUrl);
    }
    if (!this.savePath) {
      this.savePath = resolveUniqueSavePath(this.folderPath, this.filename);
      this.filename = path.basename(this.savePath);
      this.partPath = `${this.savePath}.part`;
    }
  }

  buildChunks() {
    const effectiveThreads = this.multiThreadEnabled ? this.threads : 1;
    const minChunkSize = 256 * 1024;
    if (effectiveThreads > 1 && this.acceptRanges && this.totalBytes >= 512 * 1024) {
      const count = Math.min(effectiveThreads, Math.max(1, Math.floor(this.totalBytes / minChunkSize)));
      const chunkSize = Math.floor(this.totalBytes / count);
      const chunks = [];
      let start = 0;
      for (let i = 0; i < count; i += 1) {
        const end = i === count - 1 ? this.totalBytes - 1 : start + chunkSize - 1;
        chunks.push({ index: i, start, end, downloaded: 0 });
        start = end + 1;
      }
      return chunks;
    }

    return [{
      index: 0,
      start: 0,
      end: this.totalBytes > 0 ? this.totalBytes - 1 : null,
      downloaded: 0
    }];
  }

  async downloadChunk(chunk, fileHandle, signal) {
    const resumeOffset = chunk.start + chunk.downloaded;
    if (chunk.end !== null && resumeOffset > chunk.end) {
      return;
    }

    const headers = {};
    const useRange = this.acceptRanges || chunk.end !== null || resumeOffset > 0;
    if (useRange && (this.acceptRanges || (this.multiThreadEnabled && this.threads > 1 && this.acceptRanges))) {
      headers.Range = chunk.end !== null
        ? `bytes=${resumeOffset}-${chunk.end}`
        : `bytes=${resumeOffset}-`;
    }

    const response = await this.fetchFn(this.finalUrl, {
      method: 'GET',
      headers,
      redirect: 'follow',
      signal
    });

    if (!response.ok && response.status !== 206) {
      throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
    }

    // If server ignored Range and returned full 200 on a resumed single chunk, reset offset
    if (response.status === 200 && resumeOffset > 0) {
      chunk.downloaded = 0;
    }

    if (!this.totalBytes) {
      const len = Number.parseInt(response.headers.get('content-length') || '0', 10);
      if (Number.isFinite(len) && len > 0) {
        this.totalBytes = len;
      }
    }

    if (!response.body) {
      const buf = Buffer.from(await response.arrayBuffer());
      await this.rateLimiter.consume(buf.byteLength, signal);
      await fileHandle.write(buf, 0, buf.byteLength, chunk.start + chunk.downloaded);
      chunk.downloaded += buf.byteLength;
      this.emitProgress(true);
      return;
    }

    const reader = response.body.getReader();
    try {
      while (true) {
        if (signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        await this.rateLimiter.consume(value.byteLength, signal);
        if (signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }

        const writePos = chunk.start + chunk.downloaded;
        await fileHandle.write(value, 0, value.byteLength, writePos);
        chunk.downloaded += value.byteLength;
        this.emitProgress(false);
      }
    } finally {
      reader.releaseLock();
    }
  }

  async run() {
    this.abortController = new AbortController();
    const { signal } = this.abortController;
    let fileHandle = null;

    try {
      if (!this.chunks) {
        await this.probe(signal);
        this.chunks = this.buildChunks();
        this.emitProgress(true);
        fs.mkdirSync(this.folderPath, { recursive: true });
        fileHandle = await fs.promises.open(this.partPath, 'w+');
      } else {
        if (!this.acceptRanges) {
          this.chunks.forEach((c) => { c.downloaded = 0; });
        }
        const mode = fs.existsSync(this.partPath) ? 'r+' : 'w+';
        fileHandle = await fs.promises.open(this.partPath, mode);
      }

      this.resetSpeed();
      await Promise.all(
        this.chunks.map((chunk) => this.downloadChunk(chunk, fileHandle, signal))
      );

      await fileHandle.close();
      fileHandle = null;

      if (fs.existsSync(this.partPath)) {
        fs.renameSync(this.partPath, this.savePath);
      }

      this.completed = true;
      const received = this.getReceivedBytes();
      const finalTotal = this.totalBytes || received;
      this.onDone({
        id: this.id,
        status: 'Complete',
        filename: this.filename,
        savePath: this.savePath,
        receivedBytes: received,
        totalBytes: finalTotal,
        progress: 100
      });
    } catch (error) {
      if (fileHandle) {
        await fileHandle.close().catch(() => {});
        fileHandle = null;
      }

      if (this.paused) {
        return;
      }

      if (this.cancelled) {
        if (this.partPath && fs.existsSync(this.partPath)) {
          try { fs.unlinkSync(this.partPath); } catch { /* ignore */ }
        }
        this.onDone({
          id: this.id,
          status: 'Stopped',
          filename: this.filename,
          savePath: this.savePath,
          receivedBytes: this.getReceivedBytes(),
          totalBytes: this.totalBytes,
          progress: null
        });
        return;
      }

      this.onDone({
        id: this.id,
        status: 'Failed',
        error: error?.message || 'Download failed',
        filename: this.filename,
        savePath: this.savePath,
        receivedBytes: this.getReceivedBytes(),
        totalBytes: this.totalBytes,
        progress: null
      });
    }
  }

  start() {
    this.activePromise = this.run();
    return this.activePromise;
  }

  pause() {
    if (this.paused || this.cancelled || this.completed) return;
    this.paused = true;
    this.abortController?.abort();
  }

  resume() {
    if (!this.paused || this.cancelled || this.completed) return;
    this.paused = false;
    this.activePromise = this.run();
    return this.activePromise;
  }

  cancel() {
    if (this.cancelled || this.completed) return;
    this.cancelled = true;
    this.paused = false;
    this.abortController?.abort();
    if (this.partPath && fs.existsSync(this.partPath)) {
      try { fs.unlinkSync(this.partPath); } catch { /* ignore */ }
    }
  }
}

module.exports = {
  TokenBucket,
  DownloadTask,
  parseFilenameFromHeaders,
  resolveUniqueSavePath,
  sanitizeFilename
};
