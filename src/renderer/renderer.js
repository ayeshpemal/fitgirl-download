async function fetchLinks() {
  const button = $('#fetch-button');
  button.disabled = true;
  button.textContent = 'Fetching…';
  setMessage('#fetch-message', 'Fetching page…', 'info');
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
      setMessage('#fetch-message', 'Site requires human verification or could not be reached. Use the prompt below to verify in a window.', 'warning');
    } else if (state.blockedPages.length) {
      setMessage('#fetch-message', `Links extracted, with ${state.blockedPages.length} page(s) needing verification.`, 'warning');
    } else {
      setMessage('#fetch-message', `Extracted ${response.links.length} link(s). Select the items to queue.`, 'success');
    }
    renderResults();
    renderVerificationPrompt();
  } catch (error) {
    setMessage('#fetch-message', error.message || 'Unable to fetch this page.', 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'Fetch links';
  }
}

function switchView(viewName) {
  state.activeView = viewName;
  document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.workspace > .view').forEach((section) => {
    const isTarget = section.id === `view-${viewName}`;
    section.classList.toggle('active', isTarget);
    section.hidden = !isTarget;
  });
}

function bindNavigationEvents() {
  document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView(btn.dataset.view);
    });
  });

  document.querySelectorAll('.nav-subitem[data-queue-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.queueStatusFilter = btn.dataset.queueFilter;
      document.querySelectorAll('.nav-subitem[data-queue-filter]').forEach((el) => {
        el.classList.toggle('active', el === btn);
      });
      switchView('queue');
      renderQueue();
    });
  });

  const toggleBtn = $('#toggle-fetch-options');
  const optionsPanel = $('#fetch-options');
  if (toggleBtn && optionsPanel) {
    toggleBtn.addEventListener('click', () => {
      const nextOpen = optionsPanel.hidden;
      optionsPanel.hidden = !nextOpen;
      toggleBtn.setAttribute('aria-expanded', String(nextOpen));
      toggleBtn.classList.toggle('active', nextOpen);
    });
  }
}

function bindGlobalEvents() {
  $('#fetch-button').addEventListener('click', fetchLinks);

  ['#page-url', '#link-domain'].forEach((selector) => {
    $(selector).addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !$('#fetch-button').disabled) {
        event.preventDefault();
        fetchLinks();
      }
    });
  });

  window.linkQueue.onResolveProgress((payload) => {
    setMessage('#resolve-status', `Resolving ${payload.current}/${payload.total}: ${payload.url}`, 'info');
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
    if (completedChanged) {
      renderResults();
      renderCompleted();
    }
  });

  window.linkQueue.onConfirmClose(async () => {
    const activeCount = state.queue.filter(
      (item) => item.status === 'Downloading' || item.status === 'Paused'
    ).length;
    const confirmed = await showConfirmDialog({
      title: 'Close Link Queue',
      message: activeCount
        ? `${activeCount} download(s) are still active or paused. Closing the app will stop them. Exit anyway?`
        : 'Are you sure you want to close Link Queue?',
      confirmLabel: 'Exit',
      cancelLabel: 'Stay',
      tone: activeCount ? 'danger' : 'primary'
    });
    if (confirmed) {
      await window.linkQueue.confirmAppClose();
    }
  });
}

async function init() {
  bindThemeEvents();
  bindNavigationEvents();
  bindGlobalEvents();
  bindResultsEvents();
  bindQueueEvents();
  bindCompletedEvents();
  bindSettingsEvents();
  bindVerificationEvents();

  state.settings = await window.linkQueue.getSettings();
  state.downloadFolder = state.settings.downloadFolder ?? await window.linkQueue.getDownloadFolder();
  updateFolderBar();
  syncSettingsView();
  state.queue = await window.linkQueue.listQueue();
  renderQueue();
  renderCompleted();
  renderResults();
}

init();
