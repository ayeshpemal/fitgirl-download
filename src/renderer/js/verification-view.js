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

async function completeActiveVerification(triggerButton) {
  if (!state.activeVerification || state.activeVerification.extracting) return;
  const { isMainPage, index } = state.activeVerification;
  state.activeVerification.extracting = true;
  if (triggerButton) triggerButton.disabled = true;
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
    if (response.links.length) {
      setMessage('#fetch-message', `Extracted ${response.links.length} link(s) after verification.`, 'success');
    } else {
      setMessage('#fetch-message', 'No matching links found on the verified page.', 'warning');
    }
    renderResults();
    renderVerificationPrompt();
  } catch (error) {
    if (state.activeVerification) state.activeVerification.extracting = false;
    setMessage('#fetch-message', error.message || 'Unable to extract links from verification window.', 'error');
    if (triggerButton) triggerButton.disabled = false;
  }
}

function bindVerificationEvents() {
  $('#verification-prompt').addEventListener('click', async (event) => {
    const button = event.target.closest('button');
    if (!button) return;

    if (button.dataset.verifyIndex !== undefined) {
      const index = Number(button.dataset.verifyIndex);
      const page = state.blockedPages[index];
      if (!page) return;
      button.disabled = true;
      state.activeVerification = {
        url: page.url,
        isMainPage: Boolean(page.isMainPage),
        index,
        capturedDownload: null,
        extracting: false
      };
      renderVerificationPrompt();
      try {
        await window.linkQueue.openVerification(page.url);
      } catch (error) {
        state.activeVerification = null;
        renderVerificationPrompt();
        setMessage('#fetch-message', error.message || 'Unable to open verification window.', 'error');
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
      await completeActiveVerification(button);
    }
  });

  window.linkQueue.onVerificationClosed(() => {
    if (state.activeVerification && !state.activeVerification.extracting) {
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

  window.linkQueue.onVerificationVerified(() => {
    completeActiveVerification();
  });
}

