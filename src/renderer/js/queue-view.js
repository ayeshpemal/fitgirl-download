function updateFolderBar() {
  const pathEl = $('#download-folder-path');
  const openBtn = $('#open-folder');
  if (state.downloadFolder) {
    pathEl.textContent = state.downloadFolder;
    pathEl.title = state.downloadFolder;
    openBtn.disabled = false;
  } else {
    pathEl.textContent = 'Ask when download starts';
    pathEl.removeAttribute('title');
    openBtn.disabled = true;
  }
}

function updateQueueSelectionControls() {
  const selected = getSelectedQueueItems();
  const hasSelection = selected.length > 0;
  const hasPaused = selected.some((item) => item.status === 'Paused');
  const hasAnyDownloading = state.queue.some((item) => item.status === 'Downloading');

  $('#resume-queue-selected').disabled = !hasPaused;
  $('#pause-all-downloads').disabled = !hasAnyDownloading;
  $('#delete-queue-selected').disabled = !hasSelection;
  $('#open-queue-selected').disabled = !hasSelection;
  $('#save-txt-selected').disabled = !hasSelection;
  $('#copy-links-selected').disabled = !hasSelection;
  syncMasterCheckbox('#queue-select-all', '[data-queue]');
}

function renderQueueStatusCell(item) {
  if (item.status === 'Downloading' || item.status === 'Paused') {
    const hasPct = Number.isFinite(item.progress);
    const pct = hasPct ? Math.max(0, Math.min(100, item.progress)) : 0;
    const sizeText = item.totalBytes > 0
      ? `${formatBytes(item.receivedBytes)} / ${formatBytes(item.totalBytes)}`
      : item.receivedBytes > 0
        ? formatBytes(item.receivedBytes)
        : 'Starting…';
    const label = item.status === 'Paused'
      ? `Paused${hasPct ? ` (${pct}%)` : ''}`
      : hasPct ? `${pct}%` : 'Downloading';
    return `
      <div class="progress-cell ${item.status === 'Paused' ? 'is-paused' : ''}">
        <div class="progress-meta">
          <span>${label}</span>
          <span>${escapeHtml(sizeText)}</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width: ${hasPct ? pct : 35}%"></div>
        </div>
      </div>`;
  }

  const statusClass = item.status === 'Complete'
    ? 'complete'
    : item.status === 'Ready'
      ? 'ready'
      : item.status === 'Failed' || item.status === 'Stopped'
        ? 'failed-badge'
        : 'queued';

  const errorHint = item.status === 'Failed' && item.resolveError
    ? `<span class="final-url error-text" title="${escapeHtml(item.resolveError)}">${escapeHtml(item.resolveError)}</span>`
    : '';

  return `<span class="badge ${statusClass}">${escapeHtml(item.status)}</span>${errorHint}`;
}

function renderQueueSpeedCell(item) {
  if (item.status === 'Downloading') {
    return `<span class="speed-text">${escapeHtml(formatSpeed(item.speedBytesPerSec))}</span>`;
  }
  if (item.status === 'Paused') {
    return '<span class="subtle">Paused</span>';
  }
  return '<span class="subtle">—</span>';
}

function renderQueueEtaCell(item) {
  if (
    item.status === 'Downloading'
    && item.totalBytes > 0
    && item.receivedBytes < item.totalBytes
    && item.speedBytesPerSec > 0
  ) {
    const remainingSec = (item.totalBytes - item.receivedBytes) / item.speedBytesPerSec;
    return `<span class="eta-text">${escapeHtml(formatDuration(remainingSec))}</span>`;
  }
  return '<span class="subtle">—</span>';
}

function matchesQueueFilters(item) {
  if (state.queueStatusFilter !== 'all' && item.status !== state.queueStatusFilter) {
    return false;
  }
  if (state.queueQuery) {
    const q = state.queueQuery.toLowerCase();
    const haystack = `${item.filename || ''} ${item.text || ''} ${item.url || ''} ${item.finalUrl || ''} ${item.sourceUrl || ''}`.toLowerCase();
    if (!haystack.includes(q)) return false;
  }
  return true;
}

function renderQueue() {
  const container = $('#queue');
  const readyItems = state.queue.filter((item) => item.status === 'Ready' || item.status === 'Failed' || item.status === 'Stopped');
  $('#download-direct').disabled = readyItems.length === 0;
  $('#clear-queue').disabled = state.queue.length === 0;
  updateHeaderStats();

  if (!state.queue.length) {
    container.className = 'table-wrap empty';
    container.textContent = 'Your queue is empty.';
    updateQueueSelectionControls();
    return;
  }

  const visibleItems = state.queue.filter(matchesQueueFilters);
  if (!visibleItems.length) {
    container.className = 'table-wrap empty';
    container.textContent = 'No queued items match the current filter.';
    updateQueueSelectionControls();
    return;
  }

  const table = $('#queue-template').content.cloneNode(true);
  const body = table.querySelector('tbody');

  visibleItems.forEach((item) => {
    const row = document.createElement('tr');
    const displayUrl = item.finalUrl || item.url;
    const isChecked = state.selectedQueueIds.has(item.id);
    if (isChecked) row.className = 'selected-row';

    const actionHtml = item.status === 'Downloading'
      ? `<button type="button" class="small-btn" data-pause-item="${escapeHtml(item.id)}">Pause</button>`
      : item.status === 'Paused'
        ? `<button type="button" class="small-btn" data-resume-item="${escapeHtml(item.id)}">Resume</button>`
        : item.status === 'Complete' && item.savePath
          ? `<button type="button" class="small-btn" data-show-file="${escapeHtml(item.id)}">Show file</button>`
          : item.finalUrl
            ? '<span class="badge complete">Final URL</span>'
            : '—';

    row.innerHTML = `
      <td><input type="checkbox" data-queue="${escapeHtml(item.id)}" ${isChecked ? 'checked' : ''} aria-label="Select ${escapeHtml(compactText(item))}" /></td>
      <td>
        <strong>${escapeHtml(item.filename || compactText(item))}</strong>
        <a href="${escapeHtml(displayUrl)}" title="${escapeHtml(displayUrl)}">${escapeHtml(displayUrl)}</a>
      </td>
      <td>${escapeHtml(safeHostname(item.sourceUrl))}</td>
      <td>${renderQueueStatusCell(item)}</td>
      <td>${renderQueueSpeedCell(item)}</td>
      <td>${renderQueueEtaCell(item)}</td>
      <td>${actionHtml}</td>`;
    body.append(row);
  });

  container.className = 'table-wrap';
  container.replaceChildren(table);
  updateQueueSelectionControls();
}

function getSelectedQueueItems() {
  return [...document.querySelectorAll('[data-queue]:checked')]
    .map((input) => state.queue.find((item) => item.id === input.dataset.queue))
    .filter(Boolean);
}

function bindQueueEvents() {
  $('#queue-filter')?.addEventListener('input', (event) => {
    state.queueQuery = event.target.value.trim();
    renderQueue();
  });

  $('#choose-folder').addEventListener('click', async () => {
    const folder = await window.linkQueue.chooseDownloadFolder();
    if (folder) {
      state.downloadFolder = folder;
      updateFolderBar();
      setMessage('#queue-message', `Download folder set to ${folder}`, 'info');
    }
  });

  $('#open-folder').addEventListener('click', async () => {
    if (state.downloadFolder) await window.linkQueue.openFolder(state.downloadFolder);
  });

  $('#download-direct').addEventListener('click', async () => {
    const items = state.queue.filter((item) => item.status === 'Ready' || item.status === 'Failed' || item.status === 'Stopped');
    if (!items.length) return;
    const button = $('#download-direct');
    button.disabled = true;
    setMessage(
      '#queue-message',
      items.some((item) => !item.finalUrl)
        ? 'Resolving final download URLs before starting downloads…'
        : 'Starting downloads…',
      'info'
    );
    try {
      const result = await window.linkQueue.downloadDirect({ items, folderPath: state.downloadFolder });
      state.queue = result.queue || state.queue;
      if (result.folderPath) {
        state.downloadFolder = result.folderPath;
        updateFolderBar();
      }
      if (result.cancelled) {
        setMessage('#queue-message', 'Download cancelled (no folder selected).', 'warning');
      } else if (result.noResolvedUrls) {
        setMessage('#queue-message', 'No final download URLs could be resolved for the queued items.', 'error');
      } else {
        const downloadingCount = state.queue.filter((item) => item.status === 'Downloading').length;
        setMessage('#queue-message', `Downloading ${downloadingCount} item(s) to ${result.folderPath}`, 'success');
      }
      renderQueue();
    } catch (error) {
      setMessage('#queue-message', error.message || 'Unable to start direct download.', 'error');
    } finally {
      const readyItems = state.queue.filter((item) => item.status === 'Ready' || item.status === 'Failed' || item.status === 'Stopped');
      button.disabled = readyItems.length === 0;
    }
  });

  $('#save-txt-selected').addEventListener('click', async () => {
    const items = getSelectedQueueItems();
    if (!items.length) return;
    const button = $('#save-txt-selected');
    button.disabled = true;
    if (items.some((item) => !item.finalUrl)) {
      setMessage('#queue-message', 'Resolving final download URLs before saving .txt…', 'info');
    }
    try {
      const result = await window.linkQueue.saveLinksTxt(items);
      if (result.queue) state.queue = result.queue;
      if (result.noResolvedUrls) {
        setMessage('#queue-message', 'No final download URLs could be resolved for the selected items.', 'error');
      } else if (!result.saved) {
        setMessage('#queue-message', 'Save cancelled.', 'info');
      } else {
        const skipped = (result.total ?? items.length) - result.count;
        const suffix = skipped > 0 ? ` (${skipped} unresolved item(s) skipped)` : '';
        setMessage('#queue-message', `Saved ${result.count} final link(s) to ${result.filePath}${suffix}`, 'success');
      }
      renderQueue();
    } catch (error) {
      setMessage('#queue-message', error.message || 'Unable to save final download links.', 'error');
    } finally {
      updateQueueSelectionControls();
    }
  });

  $('#copy-links-selected').addEventListener('click', async () => {
    const urls = getSelectedQueueItems().map((item) => item.finalUrl || item.url);
    if (!urls.length) return;
    await navigator.clipboard.writeText(urls.join('\n'));
    setMessage('#queue-message', `Copied ${urls.length} link(s) to clipboard.`, 'success');
  });

  $('#queue').addEventListener('change', (event) => {
    if (event.target.id === 'queue-select-all') {
      const checked = event.target.checked;
      document.querySelectorAll('[data-queue]').forEach((input) => {
        input.checked = checked;
        const id = input.dataset.queue;
        if (checked) state.selectedQueueIds.add(id);
        else state.selectedQueueIds.delete(id);
        input.closest('tr')?.classList.toggle('selected-row', checked);
      });
      updateQueueSelectionControls();
      return;
    }

    if (event.target.matches('[data-queue]')) {
      const id = event.target.dataset.queue;
      if (event.target.checked) state.selectedQueueIds.add(id);
      else state.selectedQueueIds.delete(id);
      event.target.closest('tr')?.classList.toggle('selected-row', event.target.checked);
      updateQueueSelectionControls();
    }
  });

  $('#queue').addEventListener('click', async (event) => {
    const anchor = event.target.closest('a[href]');
    if (anchor) {
      event.preventDefault();
      await window.linkQueue.openInBrowser([anchor.href]);
      return;
    }

    const pauseId = event.target.dataset.pauseItem;
    if (pauseId) {
      state.queue = await window.linkQueue.pauseDownloads([pauseId]);
      renderQueue();
      return;
    }

    const resumeId = event.target.dataset.resumeItem;
    if (resumeId) {
      state.queue = await window.linkQueue.resumeDownloads([resumeId]);
      renderQueue();
      return;
    }

    const showId = event.target.dataset.showFile;
    if (showId) {
      const item = state.queue.find((q) => q.id === showId);
      if (item && item.savePath) {
        const shown = await window.linkQueue.showItemInFolder(item.savePath);
        if (!shown) setMessage('#queue-message', 'File was moved or deleted from disk.', 'warning');
      }
    }
  });

  $('#resume-queue-selected').addEventListener('click', async () => {
    const ids = getSelectedQueueItems()
      .filter((item) => item.status === 'Paused')
      .map((item) => item.id);
    if (!ids.length) return;
    state.queue = await window.linkQueue.resumeDownloads(ids);
    setMessage('#queue-message', `Resumed ${ids.length} download(s).`, 'info');
    renderQueue();
  });

  $('#pause-all-downloads').addEventListener('click', async () => {
    state.queue = await window.linkQueue.pauseAllDownloads();
    setMessage('#queue-message', 'Paused all active downloads.', 'info');
    renderQueue();
  });

  $('#delete-queue-selected').addEventListener('click', async () => {
    const ids = [...document.querySelectorAll('[data-queue]:checked')].map((input) => input.dataset.queue);
    if (!ids.length) return;
    const confirmed = await showConfirmDialog({
      title: 'Delete selected items',
      message: `Permanently remove ${ids.length} item(s) from the queue and delete any downloaded files from disk?`,
      confirmLabel: 'Delete permanently',
      cancelLabel: 'Cancel',
      tone: 'danger'
    });
    if (!confirmed) return;
    ids.forEach((id) => state.selectedQueueIds.delete(id));
    state.queue = await window.linkQueue.deleteDownloads(ids);
    setMessage('#queue-message', `Deleted ${ids.length} item(s) from queue and storage.`, 'info');
    renderQueue();
    renderResults();
  });

  $('#open-queue-selected').addEventListener('click', async () => {
    const items = getSelectedQueueItems();
    if (!items.length) return;
    await window.linkQueue.openInBrowser(items.map((item) => item.url));
  });

  $('#clear-queue').addEventListener('click', async () => {
    const confirmed = await showConfirmDialog({
      title: 'Clear download queue',
      message: 'Remove every item from the download queue?',
      confirmLabel: 'Clear all',
      cancelLabel: 'Cancel',
      tone: 'danger'
    });
    if (!confirmed) return;
    state.selectedQueueIds.clear();
    state.queue = await window.linkQueue.clearQueue();
    setMessage('#queue-message', 'Queue cleared.', 'info');
    renderQueue();
    renderResults();
  });
}

