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
  queueQuery: '',
  completedQuery: '',
  queueStatusFilter: 'all',
  activeView: 'extractor',
  downloadFolder: null,
  settings: {
    downloadFolder: null,
    multiThreadEnabled: true,
    threadsPerDownload: 4,
    maxConcurrentDownloads: 3,
    speedLimitKBps: 0
  }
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

function formatSpeed(bytesPerSec) {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s';
  return `${formatBytes(bytesPerSec)}/s`;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.ceil(seconds);
  if (total < 60) return `${total}s`;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins < 60) return `${mins}m ${secs}s`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hours}h ${remMins}m`;
}

function setMessage(selector, text, tone = 'info') {
  const el = $(selector);
  if (el) {
    el.textContent = text || '';
    if (text && tone && tone !== 'info') {
      el.dataset.tone = tone;
    } else {
      delete el.dataset.tone;
    }
  }
  const statusText = $('#status-bar-text');
  if (statusText && text) {
    statusText.textContent = text;
    statusText.dataset.tone = tone || 'info';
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
  const navExtracted = $('#nav-extracted-count');
  const navQueued = $('#nav-queued-count');
  const navCompleted = $('#nav-completed-count');
  if (navExtracted) navExtracted.textContent = String(availableCount);
  if (navQueued) navQueued.textContent = String(state.queue.length);
  if (navCompleted) navCompleted.textContent = String(completedCount);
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

let activeConfirmResolve = null;

function showConfirmDialog({
  title = 'Confirm',
  message = 'Are you sure?',
  confirmLabel = 'OK',
  cancelLabel = 'Cancel',
  tone = 'primary'
} = {}) {
  if (activeConfirmResolve) {
    activeConfirmResolve(false);
    activeConfirmResolve = null;
  }

  const backdrop = $('#confirm-backdrop');
  const titleEl = $('#confirm-title');
  const msgEl = $('#confirm-message');
  const okBtn = $('#confirm-ok');
  const cancelBtn = $('#confirm-cancel');

  titleEl.textContent = title;
  msgEl.textContent = message;
  okBtn.textContent = confirmLabel;
  cancelBtn.textContent = cancelLabel;
  okBtn.className = tone === 'danger' ? 'danger' : 'primary';

  backdrop.hidden = false;
  cancelBtn.focus();

  return new Promise((resolve) => {
    const finish = (result) => {
      backdrop.hidden = true;
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      backdrop.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey);
      if (activeConfirmResolve === finish) activeConfirmResolve = null;
      resolve(result);
    };

    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    const onBackdrop = (event) => {
      if (event.target === backdrop) finish(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        finish(true);
      }
    };

    activeConfirmResolve = finish;
    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    backdrop.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey);
  });
}

