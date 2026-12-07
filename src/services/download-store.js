const fs = require('node:fs');
const crypto = require('node:crypto');

class DownloadStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.ensureFile();
  }

  ensureFile() {
    if (!fs.existsSync(this.filePath)) fs.writeFileSync(this.filePath, '[]', 'utf8');
  }

  read() {
    try { return JSON.parse(fs.readFileSync(this.filePath, 'utf8')); }
    catch { return []; }
  }

  write(items) { fs.writeFileSync(this.filePath, JSON.stringify(items, null, 2), 'utf8'); }
  list() { return this.read(); }

  add(items) {
    const current = this.read();
    const existingUrls = new Set(current.map((item) => item.url));
    const added = items
      .filter((item) => !existingUrls.has(item.url))
      .map((item) => ({
        ...item,
        id: crypto.randomUUID(),
        status: 'Ready',
        addedAt: new Date().toISOString()
      }));
    this.write([...added, ...current]);
    return this.list();
  }

  updateStatus(id, status) {
    return this.updateItem(id, { status });
  }

  updateItem(id, patch) {
    const items = this.read().map((item) => item.id === id ? { ...item, ...patch } : item);
    this.write(items);
    return items;
  }

  remove(ids) {
    const idSet = new Set(ids);
    const items = this.read().filter((item) => !idSet.has(item.id));
    this.write(items);
    return items;
  }

  clear() {
    this.write([]);
    return [];
  }
}

module.exports = { DownloadStore };
