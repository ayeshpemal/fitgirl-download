const state = {
  results: [],
  queue: [],
  selectedResultUrls: new Set(),
  selectedQueueIds: new Set(),
  blockedPages: [],
  activeVerification: null,
  resolving: false,
  resolveVerification: null,
  resultsQuery: '',
  resultsStatus: 'all',
  downloadFolder: null
};

const $ = (selector) => document.querySelector(selector);

function escapeHtml(value) {
  const node = document.createElement('span');
  node.textContent = value || '';
  return node.innerHTML;
}

function safeHostname(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return url || '';
  }
}

function compactText(item) {
  return item.text || safeHostname(item.url);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / (1024 ** exp);
  return `${val >= 100 || exp === 0 ? Math.round(val) : val.toFixed(1)} ${units[exp]}`;
}

function setMessage(selector, text, tone = 'info') {
  const el = $(selector);
  el.textContent = text || '';
  if (text && tone && tone !== 'info') {
    el.dataset.tone = tone;
  } else {
    delete el.dataset.tone;
  }
}

function isCompleted(item) {
  return state.queue.some((queuedItem) => queuedItem.url === item.url && queuedItem.status === 'Complete');
}

function updateHeaderStats() {
  const availableCount = state.results.filter((item) => !item.excluded && !isCompleted(item)).length;
  const completedCount = state.queue.filter((item) => item.status === 'Complete').length;
  $('#stat-extracted').textContent = String(availableCount);
  $('#stat-queued').textContent = String(state.queue.length);
  $('#stat-completed').textContent = String(completedCount);
}

function syncMasterCheckbox(masterSelector, rowSelector) {
  const master = $(masterSelector);
  if (!master) return;
  const checkboxes = [...document.querySelectorAll(`${rowSelector}:not(:disabled)`)];
  if (!checkboxes.length) {
    master.checked = false;
    master.indeterminate = false;
    master.disabled = true;
    return;
  }
  master.disabled = false;
  const checkedCount = checkboxes.filter((cb) => cb.checked).length;
  master.checked = checkedCount === checkboxes.length;
  master.indeterminate = checkedCount > 0 && checkedCount < checkboxes.length;
}

