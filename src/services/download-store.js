const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

class DownloadStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.ensureFile();
    this.items = this.read();
  }

  ensureFile() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (!fs.existsSync(this.filePath)) fs.writeFileSync(this.filePath, '[]', 'utf8');
  }

  read() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  write(items) {
    this.items = items;
    fs.writeFileSync(this.filePath, JSON.stringify(items, null, 2), 'utf8');
  }

  list() {
    return this.items.map((item) => ({ ...item }));
  }

  add(items) {
    const existingUrls = new Set(this.items.map((item) => item.url));
    const added = items
      .filter((item) => !existingUrls.has(item.url))
      .map((item) => ({
        ...item,
        id: crypto.randomUUID(),
        status: 'Ready',
        addedAt: new Date().toISOString()
      }));
    if (added.length) {
      this.write([...added, ...this.items]);
    }
    return this.list();
  }

  updateStatus(id, status) {
    return this.updateItem(id, { status });
  }

  updateItem(id, patch, { persist = true } = {}) {
    const next = this.items.map((item) => (item.id === id ? { ...item, ...patch } : item));
    if (persist) {
      this.write(next);
    } else {
      this.items = next;
    }
    return this.list();
  }

  remove(ids) {
    const idSet = new Set(ids);
    const next = this.items.filter((item) => !idSet.has(item.id));
    this.write(next);
    return this.list();
  }

  clear() {
    this.write([]);
    return [];
  }
}

module.exports = { DownloadStore };
