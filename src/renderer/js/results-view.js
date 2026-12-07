function updateSelectionControls() {
  const selectedCount = [...document.querySelectorAll('[data-result]:checked')].length;
  const hasSelection = selectedCount > 0;
  $('#queue-selected').disabled = !hasSelection || state.resolving;
  $('#resolve-selected').disabled = !hasSelection || state.resolving;
  $('#queue-selected').textContent = hasSelection
    ? `Add ${selectedCount} to queue`
    : 'Add selected to queue';
  syncMasterCheckbox('#results-select-all', '[data-result]');
}

function matchesResultFilters(item) {
  const completedItem = isCompleted(item);
  if (state.resultsStatus === 'available' && (item.excluded || completedItem)) return false;
  if (state.resultsStatus === 'resolved' && (!item.finalUrl || item.excluded || completedItem)) return false;
  if (state.resultsStatus === 'completed' && !completedItem) return false;
  if (state.resultsStatus === 'excluded' && !item.excluded) return false;

  if (state.resultsQuery) {
    const q = state.resultsQuery.toLowerCase();
    const haystack = `${item.text || ''} ${item.url || ''} ${item.finalUrl || ''}`.toLowerCase();
    if (!haystack.includes(q)) return false;
  }
  return true;
}

function renderResults() {
  const container = $('#results');
  const completed = state.results.filter((item) => isCompleted(item));
  const available = state.results.filter((item) => !item.excluded && !isCompleted(item));
  const excluded = state.results.filter((item) => item.excluded).length;

  $('#result-count').textContent = state.results.length
    ? `${state.results.length} links found · ${available.length} available · ${completed.length} completed · ${excluded} excluded`
    : 'Fetch a page to see its links.';

  updateHeaderStats();

  if (!state.results.length) {
    container.className = 'table-wrap empty';
    container.textContent = 'No links extracted yet.';
    updateSelectionControls();
    return;
  }

  const visibleEntries = state.results
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => matchesResultFilters(item));

  if (!visibleEntries.length) {
    container.className = 'table-wrap empty';
    container.textContent = 'No extracted links match the current filter.';
    updateSelectionControls();
    return;
  }

  const table = $('#results-template').content.cloneNode(true);
  const body = table.querySelector('tbody');

  visibleEntries.forEach(({ item, index }) => {
    const row = document.createElement('tr');
    const completedItem = isCompleted(item);
    const isChecked = !item.excluded && !completedItem && state.selectedResultUrls.has(item.url);

    if (item.excluded || completedItem) row.className = 'excluded';
    else if (isChecked) row.className = 'selected-row';

    row.innerHTML = `
      <td><input type="checkbox" data-result="${index}" ${(item.excluded || completedItem) ? 'disabled' : (isChecked ? 'checked' : '')} aria-label="Select ${escapeHtml(compactText(item))}" /></td>
      <td>
        <strong>${escapeHtml(compactText(item))}</strong>
        <a href="${escapeHtml(item.url)}" title="${escapeHtml(item.url)}">${escapeHtml(item.url)}</a>
        ${item.finalUrl ? `<span class="final-url" title="${escapeHtml(item.finalUrl)}">Final: ${escapeHtml(item.finalUrl)}</span>` : ''}
        ${item.resolveError ? `<span class="final-url error-text">${escapeHtml(item.resolveError)}</span>` : ''}
      </td>
      <td>${escapeHtml(item.finalUrl ? 'Direct file' : item.type)}</td>
      <td>${item.excluded
        ? `<span class="badge excluded-badge">Excluded: ${escapeHtml(item.excludedBy)}</span>`
        : completedItem
          ? `<span class="badge complete">Completed</span><button type="button" class="small-btn make-available" data-make-available="${index}">Make available</button>`
          : item.finalUrl
            ? '<span class="badge complete">Final URL ready</span>'
            : '<span class="badge ready">Available</span>'}</td>`;
    body.append(row);
  });

  container.className = 'table-wrap';
  container.replaceChildren(table);
  updateSelectionControls();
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

function bindResultsEvents() {
  $('#results-filter').addEventListener('input', (event) => {
    state.resultsQuery = event.target.value.trim();
    renderResults();
  });

  $('#results-status-filter').addEventListener('change', (event) => {
    state.resultsStatus = event.target.value;
    renderResults();
  });

  $('#select-all').addEventListener('click', () => {
    document.querySelectorAll('[data-result]:not(:disabled)').forEach((input) => {
      input.checked = true;
      const item = state.results[Number(input.dataset.result)];
      if (item) state.selectedResultUrls.add(item.url);
      input.closest('tr')?.classList.add('selected-row');
    });
    updateSelectionControls();
  });

  $('#deselect-all').addEventListener('click', () => {
    document.querySelectorAll('[data-result]').forEach((input) => {
      input.checked = false;
      const item = state.results[Number(input.dataset.result)];
      if (item) state.selectedResultUrls.delete(item.url);
      input.closest('tr')?.classList.remove('selected-row');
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
      input.closest('tr')?.classList.toggle('selected-row', checked);
    });
    updateSelectionControls();
  });

  $('#results').addEventListener('change', (event) => {
    if (event.target.id === 'results-select-all') {
      const checked = event.target.checked;
      document.querySelectorAll('[data-result]:not(:disabled)').forEach((input) => {
        input.checked = checked;
        const item = state.results[Number(input.dataset.result)];
        if (item) {
          if (checked) state.selectedResultUrls.add(item.url);
          else state.selectedResultUrls.delete(item.url);
        }
        input.closest('tr')?.classList.toggle('selected-row', checked);
      });
      updateSelectionControls();
      return;
    }

    if (event.target.matches('[data-result]')) {
      const item = state.results[Number(event.target.dataset.result)];
      if (item) {
        if (event.target.checked) state.selectedResultUrls.add(item.url);
        else state.selectedResultUrls.delete(item.url);
      }
      event.target.closest('tr')?.classList.toggle('selected-row', event.target.checked);
      updateSelectionControls();
    }
  });

  $('#results').addEventListener('click', async (event) => {
    const anchor = event.target.closest('a[href]');
    if (anchor) {
      event.preventDefault();
      await window.linkQueue.openInBrowser([anchor.href]);
      return;
    }

    const resultIndex = event.target.dataset.makeAvailable;
    if (resultIndex === undefined) return;
    const item = state.results[Number(resultIndex)];
    const completedItem = state.queue.find((q) => q.url === item.url && q.status === 'Complete');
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
    setMessage('#resolve-status', `Resolving 0/${selected.length}…`, 'info');
    try {
      const resolvedItems = await window.linkQueue.startResolve(selected);
      const resolvedCount = resolvedItems.filter((item) => item.resolved).length;
      setMessage('#resolve-status', `Resolved ${resolvedCount} of ${selected.length} link(s).`, resolvedCount ? 'success' : 'warning');
    } catch (error) {
      setMessage('#resolve-status', error.message || 'Unable to resolve final download URLs.', 'error');
    } finally {
      state.resolving = false;
      state.resolveVerification = null;
      renderVerificationPrompt();
      renderResults();
    }
  });

  $('#queue-selected').addEventListener('click', async () => {
    const selected = [...document.querySelectorAll('[data-result]:checked')]
      .map((input) => state.results[Number(input.dataset.result)])
      .filter(Boolean);
    if (!selected.length) return;
    const prevLen = state.queue.length;
    state.queue = await window.linkQueue.addToQueue(selected);
    const addedCount = Math.max(0, state.queue.length - prevLen);
    setMessage(
      '#queue-message',
      addedCount ? `Added ${addedCount} item(s) to the queue.` : 'Selected items are already in the queue.',
      addedCount ? 'success' : 'info'
    );
    renderQueue();
  });
}

