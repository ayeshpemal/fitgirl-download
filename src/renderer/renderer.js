const state = {
  results: [],
  queue: [],
  selectedResultUrls: new Set(),
  selectedQueueIds: new Set(),
  blockedPages: [],
  activeVerification: null,
  resolving: false,
  resolveVerification: null
};
const $ = (selector) => document.querySelector(selector);

function escapeHtml(value) {
  const node = document.createElement('span');
  node.textContent = value || '';
  return node.innerHTML;
}

function compactText(item) { return item.text || new URL(item.url).hostname; }

function isCompleted(item) {
  return state.queue.some((queuedItem) => queuedItem.url === item.url && queuedItem.status === 'Complete');
}

function updateSelectionControls() {
  const hasSelection = Boolean(document.querySelector('[data-result]:checked'));
  $('#queue-selected').disabled = !hasSelection || state.resolving;
  $('#resolve-selected').disabled = !hasSelection || state.resolving;
}

function updateQueueSelectionControls() {
  const hasSelection = Boolean(document.querySelector('[data-queue]:checked'));
  $('#remove-queue-selected').disabled = !hasSelection;
  $('#open-queue-selected').disabled = !hasSelection;
  $('#save-txt-selected').disabled = !hasSelection;
  $('#copy-links-selected').disabled = !hasSelection;
}

function renderResults() {
  const container = $('#results');
  const completed = state.results.filter((item) => isCompleted(item));
  const available = state.results.filter((item) => !item.excluded && !isCompleted(item));
  const excluded = state.results.filter((item) => item.excluded).length;
  $('#result-count').textContent = `${state.results.length} links found · ${available.length} available · ${completed.length} completed · ${excluded} excluded`;
  if (!state.results.length) {
    container.className = 'table-wrap empty';
    container.textContent = 'No links extracted yet.';
    updateSelectionControls();
    return;
  }
  const table = $('#results-template').content.cloneNode(true);
  const body = table.querySelector('tbody');
  state.results.forEach((item, index) => {
    const row = document.createElement('tr');
    const completedItem = isCompleted(item);
    const isChecked = !item.excluded && !completedItem && state.selectedResultUrls.has(item.url);
    if (item.excluded || completedItem) row.className = 'excluded';
    row.innerHTML = `
      <td><input type="checkbox" data-result="${index}" ${(item.excluded || completedItem) ? 'disabled' : (isChecked ? 'checked' : '')} aria-label="Select ${escapeHtml(compactText(item))}" /></td>
      <td>
        <strong>${escapeHtml(compactText(item))}</strong>
        <a href="${escapeHtml(item.url)}" title="${escapeHtml(item.url)}">${escapeHtml(item.url)}</a>
        ${item.finalUrl ? `<span class="final-url" title="${escapeHtml(item.finalUrl)}">Final: ${escapeHtml(item.finalUrl)}</span>` : ''}
        ${item.resolveError ? `<span class="final-url" style="color: var(--danger)">${escapeHtml(item.resolveError)}</span>` : ''}
      </td>
      <td>${escapeHtml(item.finalUrl ? 'Direct file' : item.type)}</td>
      <td>${item.excluded
        ? `<span class="badge excluded-badge">Excluded: ${escapeHtml(item.excludedBy)}</span>`
        : completedItem
          ? `<span class="badge complete">Completed</span><button class="make-available" data-make-available="${index}">Make available</button>`
          : item.finalUrl
            ? '<span class="badge complete">Final URL ready</span>'
            : '<span class="badge ready">Available</span>'}</td>`;
    body.append(row);
  });
  container.className = 'table-wrap';
  container.replaceChildren(table);
  updateSelectionControls();
}

function renderQueue() {
  const container = $('#queue');
  const readyItems = state.queue.filter((item) => item.status === 'Ready' || item.status === 'Failed');
  $('#download-direct').disabled = readyItems.length === 0;
  $('#clear-queue').disabled = state.queue.length === 0;
  if (!state.queue.length) {
    container.className = 'table-wrap empty';
    container.textContent = 'Your queue is empty.';
    updateQueueSelectionControls();
    return;
  }
  const table = $('#queue-template').content.cloneNode(true);
  const body = table.querySelector('tbody');
  state.queue.forEach((item) => {
    const row = document.createElement('tr');
    const displayUrl = item.finalUrl || item.url;
    const statusClass = item.status === 'Complete'
      ? 'complete'
      : item.status === 'Ready'
        ? 'ready'
        : item.status === 'Failed'
          ? 'failed-badge'
          : 'queued';
    const statusLabel = item.status === 'Downloading' && Number.isFinite(item.progress)
      ? `Downloading ${item.progress}%`
      : item.status;
    row.innerHTML = `
      <td><input type="checkbox" data-queue="${escapeHtml(item.id)}" ${state.selectedQueueIds.has(item.id) ? 'checked' : ''} aria-label="Select ${escapeHtml(compactText(item))}" /></td>
      <td>
        <strong>${escapeHtml(item.filename || compactText(item))}</strong>
        <a href="${escapeHtml(displayUrl)}" title="${escapeHtml(displayUrl)}">${escapeHtml(displayUrl)}</a>
      </td>
      <td>${escapeHtml(new URL(item.sourceUrl).hostname)}</td>
      <td><span class="badge ${statusClass}">${escapeHtml(statusLabel)}</span></td>
      <td>${item.finalUrl ? '<span class="badge complete">Final URL</span>' : '—'}</td>`;
    body.append(row);
  });
  container.className = 'table-wrap';
  container.replaceChildren(table);
  updateQueueSelectionControls();
}

function selectAvailableResults(links) {
  for (const item of links) {
    if (!item.excluded && !isCompleted(item)) {
      state.selectedResultUrls.add(item.url);
    }
  }
}

function mergeResults(newLinks) {
  const existing = new Set(state.results.map((item) => item.url));
  const additions = newLinks.filter((item) => !existing.has(item.url));
  state.results = [...state.results, ...additions];
  selectAvailableResults(additions);
}

function renderVerificationPrompt() {
  const container = $('#verification-prompt');
  if (!state.activeVerification && !state.resolveVerification && !state.blockedPages.length) {
    container.hidden = true;
    container.replaceChildren();
    return;
  }

  container.hidden = false;
  if (state.resolveVerification) {
    const { url, text, reason } = state.resolveVerification;
    container.innerHTML = `
      <div class="prompt-head">
        <strong>Human verification or manual click needed</strong>
        <div class="prompt-actions">
          <button type="button" class="primary" data-resolve-action="continue">Continue</button>
          <button type="button" data-resolve-action="skip">Skip item</button>
          <button type="button" data-resolve-action="cancel">Cancel all</button>
        </div>
      </div>
      <div class="prompt-item">
        <div class="prompt-item-info">
          <strong>${escapeHtml(text || url)}</strong>
          <span>${escapeHtml(reason)} — ${escapeHtml(url)}</span>
        </div>
      </div>`;
    return;
  }

  if (state.activeVerification) {
    const { url, capturedDownload } = state.activeVerification;
    const statusText = capturedDownload
      ? `Download URL captured (${escapeHtml(capturedDownload.filename || capturedDownload.url)}). Click "Continue & extract" to add it.`
      : 'Complete the human verification in the popup window, then click "Continue & extract".';
    container.innerHTML = `
      <div class="prompt-head">
        <strong>Verification window open</strong>
        <div class="prompt-actions">
          <button type="button" class="primary" data-verify-action="extract">Continue &amp; extract</button>
          <button type="button" data-verify-action="cancel">Cancel</button>
        </div>
      </div>
      <div class="prompt-item">
        <div class="prompt-item-info">
          <strong>${escapeHtml(url)}</strong>
          <span>${statusText}</span>
        </div>
      </div>`;
    return;
  }

  const itemsHtml = state.blockedPages
    .map((page, index) => `
      <div class="prompt-item">
        <div class="prompt-item-info">
          <strong>${escapeHtml(page.text || page.url)}</strong>
          <span title="${escapeHtml(page.url)}">${escapeHtml(page.reason)} — ${escapeHtml(page.url)}</span>
        </div>
        <button type="button" data-verify-index="${index}">Verify in window</button>
      </div>`)
    .join('');

  container.innerHTML = `
    <div class="prompt-head">
      <strong>Human verification or unreachable site (${state.blockedPages.length})</strong>
      <button type="button" data-verify-action="dismiss">Dismiss</button>
    </div>
    <p class="subtle">Some pages could not be fetched directly. Open a page to complete verification yourself, then extract its links.</p>
    <div class="prompt-list">${itemsHtml}</div>`;
}

async function loadQueue() {
  state.queue = await window.linkQueue.listQueue();
  renderQueue();
}

$('#fetch-button').addEventListener('click', async () => {
  const button = $('#fetch-button');
  const message = $('#fetch-message');
  button.disabled = true;
  message.textContent = 'Fetching page…';
  state.blockedPages = [];
  state.activeVerification = null;
  renderVerificationPrompt();
  try {
    const response = await window.linkQueue.fetchLinks({
      url: $('#page-url').value.trim(),
      domain: $('#link-domain').value.trim(),
      excludedKeywords: $('#exclude-keywords').value
    });
    state.results = response.links;
    state.selectedResultUrls = new Set();
    state.blockedPages = response.blockedPages || [];
    state.queue = await window.linkQueue.listQueue();
    selectAvailableResults(state.results);
    if (response.mainPageBlocked) {
      message.textContent = 'Site requires human verification or could not be reached. Use the prompt below to verify in a window.';
    } else if (state.blockedPages.length) {
      message.textContent = `Links extracted, with ${state.blockedPages.length} page(s) needing verification.`;
    } else {
      message.textContent = 'Links extracted. Select the items to queue.';
    }
    renderResults();
    renderVerificationPrompt();
  } catch (error) {
    message.textContent = error.message || 'Unable to fetch this page.';
  } finally {
    button.disabled = false;
  }
});

$('#verification-prompt').addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const message = $('#fetch-message');

  if (button.dataset.verifyIndex !== undefined) {
    const index = Number(button.dataset.verifyIndex);
    const page = state.blockedPages[index];
    if (!page) return;
    button.disabled = true;
    try {
      await window.linkQueue.openVerification(page.url);
      state.activeVerification = {
        url: page.url,
        isMainPage: Boolean(page.isMainPage),
        index,
        capturedDownload: null
      };
      renderVerificationPrompt();
    } catch (error) {
      message.textContent = error.message || 'Unable to open verification window.';
      button.disabled = false;
    }
    return;
  }

  const resolveAction = button.dataset.resolveAction;
  if (resolveAction === 'continue') {
    state.resolveVerification = null;
    renderVerificationPrompt();
    await window.linkQueue.continueResolve();
    return;
  }
  if (resolveAction === 'skip') {
    state.resolveVerification = null;
    renderVerificationPrompt();
    await window.linkQueue.skipResolve();
    return;
  }
  if (resolveAction === 'cancel') {
    state.resolveVerification = null;
    renderVerificationPrompt();
    await window.linkQueue.cancelResolve();
    return;
  }

  const action = button.dataset.verifyAction;
  if (action === 'dismiss') {
    state.blockedPages = [];
    renderVerificationPrompt();
  } else if (action === 'cancel') {
    await window.linkQueue.cancelVerification();
    state.activeVerification = null;
    renderVerificationPrompt();
  } else if (action === 'extract' && state.activeVerification) {
    const { isMainPage, index } = state.activeVerification;
    button.disabled = true;
    try {
      const response = await window.linkQueue.extractFromVerification({
        domain: $('#link-domain').value.trim(),
        excludedKeywords: $('#exclude-keywords').value,
        isMainPage
      });
      mergeResults(response.links || []);
      state.blockedPages.splice(index, 1);
      if (response.blockedPages && response.blockedPages.length) {
        state.blockedPages.push(...response.blockedPages);
      }
      state.activeVerification = null;
      state.queue = await window.linkQueue.listQueue();
      message.textContent = response.links.length
        ? `Extracted ${response.links.length} link(s) after verification.`
        : 'No matching links found on the verified page.';
      renderResults();
      renderVerificationPrompt();
    } catch (error) {
      message.textContent = error.message || 'Unable to extract links from verification window.';
      button.disabled = false;
    }
  }
});

window.linkQueue.onVerificationClosed(() => {
  if (state.activeVerification) {
    state.activeVerification = null;
    renderVerificationPrompt();
  }
});

window.linkQueue.onVerificationDownloadCaptured((payload) => {
  if (state.activeVerification) {
    state.activeVerification.capturedDownload = payload;
    renderVerificationPrompt();
  }
});

$('#select-all').addEventListener('click', () => {
  document.querySelectorAll('[data-result]:not(:disabled)').forEach((input) => {
    input.checked = true;
    const item = state.results[Number(input.dataset.result)];
    if (item) state.selectedResultUrls.add(item.url);
  });
  updateSelectionControls();
});

$('#deselect-all').addEventListener('click', () => {
  document.querySelectorAll('[data-result]').forEach((input) => {
    input.checked = false;
    const item = state.results[Number(input.dataset.result)];
    if (item) state.selectedResultUrls.delete(item.url);
  });
  updateSelectionControls();
});

$('#select-top').addEventListener('click', () => {
  const count = Number.parseInt($('#select-top-count').value, 10);
  const available = [...document.querySelectorAll('[data-result]:not(:disabled)')];
  available.forEach((input, index) => {
    const checked = Number.isInteger(count) && count > 0 && index < count;
    input.checked = checked;
    const item = state.results[Number(input.dataset.result)];
    if (item) {
      if (checked) state.selectedResultUrls.add(item.url);
      else state.selectedResultUrls.delete(item.url);
    }
  });
  updateSelectionControls();
});

$('#results').addEventListener('change', (event) => {
  if (event.target.matches('[data-result]')) {
    const item = state.results[Number(event.target.dataset.result)];
    if (item) {
      if (event.target.checked) state.selectedResultUrls.add(item.url);
      else state.selectedResultUrls.delete(item.url);
    }
    updateSelectionControls();
  }
});

$('#results').addEventListener('click', async (event) => {
  const resultIndex = event.target.dataset.makeAvailable;
  if (resultIndex === undefined) return;
  const item = state.results[Number(resultIndex)];
  const completedItem = state.queue.find((queuedItem) => queuedItem.url === item.url && queuedItem.status === 'Complete');
  if (!completedItem) return;
  state.queue = await window.linkQueue.updateStatus(completedItem.id, 'Ready');
  renderResults();
  renderQueue();
});

$('#resolve-selected').addEventListener('click', async () => {
  const selected = [...document.querySelectorAll('[data-result]:checked')]
    .map((input) => state.results[Number(input.dataset.result)])
    .filter(Boolean);
  if (!selected.length || state.resolving) return;

  state.resolving = true;
  updateSelectionControls();
  const status = $('#resolve-status');
  status.textContent = `Resolving 0/${selected.length}…`;
  try {
    const resolvedItems = await window.linkQueue.startResolve(selected);
    const resolvedCount = resolvedItems.filter((item) => item.resolved).length;
    status.textContent = `Resolved ${resolvedCount} of ${selected.length} link(s).`;
  } catch (error) {
    status.textContent = error.message || 'Unable to resolve final download URLs.';
  } finally {
    state.resolving = false;
    state.resolveVerification = null;
    renderVerificationPrompt();
    renderResults();
  }
});

$('#queue-selected').addEventListener('click', async () => {
  const selected = [...document.querySelectorAll('[data-result]:checked')]
    .map((input) => state.results[Number(input.dataset.result)]);
  if (!selected.length) return;
  state.queue = await window.linkQueue.addToQueue(selected);
  renderQueue();
});

$('#download-direct').addEventListener('click', async () => {
  const items = state.queue.filter((item) => item.status === 'Ready' || item.status === 'Failed');
  if (!items.length) return;
  const message = $('#queue-message');
  $('#download-direct').disabled = true;
  message.textContent = items.some((item) => !item.finalUrl)
    ? 'Resolving final download URLs before starting downloads…'
    : 'Starting downloads…';
  try {
    const result = await window.linkQueue.downloadDirect({ items });
    state.queue = result.queue || state.queue;
    if (result.cancelled) {
      message.textContent = 'Download cancelled (no folder selected).';
    } else if (result.noResolvedUrls) {
      message.textContent = 'No final download URLs could be resolved for the queued items.';
    } else {
      const downloadingCount = state.queue.filter((item) => item.status === 'Downloading').length;
      message.textContent = `Downloading ${downloadingCount} item(s) to ${result.folderPath}`;
    }
    renderQueue();
  } catch (error) {
    message.textContent = error.message || 'Unable to start direct download.';
  } finally {
    $('#download-direct').disabled = false;
  }
});

$('#save-txt-selected').addEventListener('click', async () => {
  const urls = [...document.querySelectorAll('[data-queue]:checked')]
    .map((input) => state.queue.find((item) => item.id === input.dataset.queue))
    .filter(Boolean)
    .map((item) => item.finalUrl || item.url);
  if (!urls.length) return;
  const result = await window.linkQueue.saveLinksTxt(urls);
  $('#queue-message').textContent = result.saved
    ? `Saved ${result.count} link(s) to ${result.filePath}`
    : 'Save cancelled.';
});

$('#copy-links-selected').addEventListener('click', async () => {
  const urls = [...document.querySelectorAll('[data-queue]:checked')]
    .map((input) => state.queue.find((item) => item.id === input.dataset.queue))
    .filter(Boolean)
    .map((item) => item.finalUrl || item.url);
  if (!urls.length) return;
  await navigator.clipboard.writeText(urls.join('\n'));
  $('#queue-message').textContent = `Copied ${urls.length} link(s) to clipboard.`;
});

$('#queue').addEventListener('change', (event) => {
  if (event.target.matches('[data-queue]')) {
    const id = event.target.dataset.queue;
    if (event.target.checked) state.selectedQueueIds.add(id);
    else state.selectedQueueIds.delete(id);
    updateQueueSelectionControls();
  }
});

$('#remove-queue-selected').addEventListener('click', async () => {
  const ids = [...document.querySelectorAll('[data-queue]:checked')].map((input) => input.dataset.queue);
  if (!ids.length) return;
  state.queue = await window.linkQueue.removeFromQueue(ids);
  renderQueue();
  renderResults();
});

$('#open-queue-selected').addEventListener('click', async () => {
  const items = [...document.querySelectorAll('[data-queue]:checked')]
    .map((input) => state.queue.find((item) => item.id === input.dataset.queue))
    .filter(Boolean);
  if (!items.length) return;
  await window.linkQueue.openInBrowser(items.map((item) => item.url));
});

$('#clear-queue').addEventListener('click', async () => {
  if (!window.confirm('Remove every item from the download queue?')) return;
  state.queue = await window.linkQueue.clearQueue();
  renderQueue();
  renderResults();
});

window.linkQueue.onResolveProgress((payload) => {
  $('#resolve-status').textContent = `Resolving ${payload.current}/${payload.total}: ${payload.url}`;
});

window.linkQueue.onResolveNeedsVerification((payload) => {
  state.resolveVerification = payload;
  renderVerificationPrompt();
});

window.linkQueue.onResolveVerificationCleared(() => {
  state.resolveVerification = null;
  renderVerificationPrompt();
});

window.linkQueue.onResolveItemResolved((resolved) => {
  state.resolveVerification = null;
  renderVerificationPrompt();
  const idx = state.results.findIndex((item) => item.url === resolved.url);
  if (idx !== -1) {
    state.results[idx] = { ...state.results[idx], ...resolved };
    renderResults();
  }
});

window.linkQueue.onDownloadUpdated((queue) => {
  const prevCompleted = new Set(state.queue.filter((i) => i.status === 'Complete').map((i) => i.url));
  const nextCompleted = new Set(queue.filter((i) => i.status === 'Complete').map((i) => i.url));
  const completedChanged = prevCompleted.size !== nextCompleted.size
    || [...nextCompleted].some((url) => !prevCompleted.has(url));

  state.queue = queue;
  const activeIds = new Set(queue.map((i) => i.id));
  for (const id of [...state.selectedQueueIds]) {
    if (!activeIds.has(id)) state.selectedQueueIds.delete(id);
  }
  renderQueue();
  if (completedChanged) renderResults();
});

loadQueue();
