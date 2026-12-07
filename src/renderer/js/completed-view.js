function getCompletedItems() {
  return state.queue.filter((item) => item.status === 'Complete');
}

function matchesCompletedFilters(item) {
  if (!state.completedQuery) return true;
  const q = state.completedQuery.toLowerCase();
  const haystack = `${item.filename || ''} ${item.text || ''} ${item.url || ''} ${item.finalUrl || ''} ${item.sourceUrl || ''}`.toLowerCase();
  return haystack.includes(q);
}

function renderCompleted() {
  const container = $('#completed-list');
  const clearBtn = $('#clear-completed');
  if (!container) return;

  const completedItems = getCompletedItems();
  if (clearBtn) clearBtn.disabled = completedItems.length === 0;
  updateHeaderStats();

  if (!completedItems.length) {
    container.className = 'table-wrap empty';
    container.textContent = 'No completed downloads yet.';
    return;
  }

  const visibleItems = completedItems.filter(matchesCompletedFilters);
  if (!visibleItems.length) {
    container.className = 'table-wrap empty';
    container.textContent = 'No completed downloads match the current search.';
    return;
  }

  const table = $('#completed-template').content.cloneNode(true);
  const body = table.querySelector('tbody');

  visibleItems.forEach((item, index) => {
    const row = document.createElement('tr');
    const displayUrl = item.finalUrl || item.url;
    const sizeText = item.totalBytes > 0
      ? formatBytes(item.totalBytes)
      : item.receivedBytes > 0
        ? formatBytes(item.receivedBytes)
        : '—';
    const actionHtml = item.savePath
      ? `<button type="button" class="small-btn" data-show-completed-file="${escapeHtml(item.id)}">Show file</button>`
      : '<span class="subtle">—</span>';

    row.innerHTML = `
      <td><span class="subtle">${index + 1}</span></td>
      <td>
        <strong>${escapeHtml(item.filename || compactText(item))}</strong>
        <a href="${escapeHtml(displayUrl)}" title="${escapeHtml(displayUrl)}">${escapeHtml(displayUrl)}</a>
      </td>
      <td>${escapeHtml(safeHostname(item.sourceUrl))}</td>
      <td><span class="subtle">${escapeHtml(sizeText)}</span></td>
      <td><span class="badge complete">Complete</span></td>
      <td>${actionHtml}</td>`;
    body.append(row);
  });

  container.className = 'table-wrap';
  container.replaceChildren(table);
}

function bindCompletedEvents() {
  $('#completed-filter')?.addEventListener('input', (event) => {
    state.completedQuery = event.target.value.trim();
    renderCompleted();
  });

  $('#completed-list')?.addEventListener('click', async (event) => {
    const anchor = event.target.closest('a[href]');
    if (anchor) {
      event.preventDefault();
      await window.linkQueue.openInBrowser([anchor.href]);
      return;
    }

    const showId = event.target.dataset.showCompletedFile;
    if (showId) {
      const item = state.queue.find((q) => q.id === showId);
      if (item && item.savePath) {
        const shown = await window.linkQueue.showItemInFolder(item.savePath);
        if (!shown) setMessage('#completed-message', 'File was moved or deleted from disk.', 'warning');
      }
    }
  });

  $('#clear-completed')?.addEventListener('click', async () => {
    const completedIds = getCompletedItems().map((item) => item.id);
    if (!completedIds.length) return;

    const confirmed = await showConfirmDialog({
      title: 'Clear completed log',
      message: `Remove ${completedIds.length} completed item(s) from the app log? Downloaded files on disk will not be deleted.`,
      confirmLabel: 'Clear all',
      cancelLabel: 'Cancel',
      tone: 'primary'
    });
    if (!confirmed) return;

    completedIds.forEach((id) => state.selectedQueueIds.delete(id));
    state.queue = await window.linkQueue.removeFromQueue(completedIds);
    setMessage('#completed-message', `Cleared ${completedIds.length} completed item(s) from the log.`, 'success');
    renderCompleted();
    renderQueue();
    renderResults();
  });
}

