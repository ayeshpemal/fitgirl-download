function formatSpeedLimitBadge(kbps) {
  if (!kbps || kbps <= 0) return 'Unlimited';
  if (kbps >= 1024 && kbps % 1024 === 0) return `${kbps / 1024} MB/s`;
  if (kbps >= 1024) return `${(kbps / 1024).toFixed(1)} MB/s`;
  return `${kbps} KB/s`;
}

function syncSettingsView() {
  const s = state.settings || {};
  const multiToggle = $('#setting-multithread-enabled');
  const threadsInput = $('#setting-threads');
  const threadsVal = $('#setting-threads-val');
  const threadsGroup = $('#setting-threads-group');
  const maxInput = $('#setting-max-downloads');
  const maxVal = $('#setting-max-downloads-val');
  const speedInput = $('#setting-speed-limit');
  const speedUnit = $('#setting-speed-unit');
  const speedBadge = $('#setting-speed-limit-badge');
  const folderEl = $('#setting-download-folder');

  const multiEnabled = s.multiThreadEnabled !== false;
  const threads = Number(s.threadsPerDownload) || 4;
  const maxDownloads = Number(s.maxConcurrentDownloads) || 3;
  const speedKBps = Math.max(0, Number(s.speedLimitKBps) || 0);

  if (multiToggle) multiToggle.checked = multiEnabled;
  if (threadsInput) {
    threadsInput.value = String(threads);
    threadsInput.disabled = !multiEnabled;
  }
  if (threadsVal) {
    threadsVal.textContent = multiEnabled ? `${threads} thread${threads === 1 ? '' : 's'}` : 'Off (1 thread)';
  }
  if (threadsGroup) {
    threadsGroup.classList.toggle('is-disabled', !multiEnabled);
  }

  if (maxInput) maxInput.value = String(maxDownloads);
  if (maxVal) maxVal.textContent = String(maxDownloads);

  if (speedBadge) speedBadge.textContent = formatSpeedLimitBadge(speedKBps);

  if (speedInput && speedUnit) {
    const unit = speedUnit.value;
    if (speedKBps === 0) {
      speedInput.value = '0';
    } else if (unit === 'MB') {
      const mbVal = speedKBps / 1024;
      speedInput.value = Number.isInteger(mbVal) ? String(mbVal) : mbVal.toFixed(2);
    } else {
      speedInput.value = String(speedKBps);
    }
  }

  document.querySelectorAll('#speed-limit-presets button').forEach((btn) => {
    const presetKbps = Number(btn.dataset.speedKbps);
    btn.classList.toggle('active', presetKbps === speedKBps);
  });

  if (folderEl) {
    const folder = state.downloadFolder || s.downloadFolder;
    folderEl.textContent = folder || 'Ask when download starts';
    if (folder) folderEl.title = folder;
    else folderEl.removeAttribute('title');
  }
}

async function applySettingsPatch(patch, feedbackText) {
  try {
    state.settings = await window.linkQueue.updateSettings(patch);
    syncSettingsView();
    if (feedbackText) {
      setMessage('#settings-message', feedbackText, 'success');
    }
  } catch (error) {
    setMessage('#settings-message', error.message || 'Unable to save settings.', 'error');
  }
}

function bindSettingsEvents() {
  $('#setting-multithread-enabled')?.addEventListener('change', (event) => {
    const enabled = event.target.checked;
    applySettingsPatch(
      { multiThreadEnabled: enabled },
      enabled ? 'Multi-thread download enabled.' : 'Multi-thread download disabled.'
    );
  });

  $('#setting-threads')?.addEventListener('input', (event) => {
    const threads = Number.parseInt(event.target.value, 10) || 4;
    const threadsVal = $('#setting-threads-val');
    if (threadsVal) threadsVal.textContent = `${threads} thread${threads === 1 ? '' : 's'}`;
  });

  $('#setting-threads')?.addEventListener('change', (event) => {
    const threads = Number.parseInt(event.target.value, 10) || 4;
    applySettingsPatch({ threadsPerDownload: threads }, `Threads per download set to ${threads}.`);
  });

  $('#setting-max-downloads')?.addEventListener('input', (event) => {
    const maxDownloads = Number.parseInt(event.target.value, 10) || 3;
    const maxVal = $('#setting-max-downloads-val');
    if (maxVal) maxVal.textContent = String(maxDownloads);
  });

  $('#setting-max-downloads')?.addEventListener('change', (event) => {
    const maxDownloads = Number.parseInt(event.target.value, 10) || 3;
    applySettingsPatch({ maxConcurrentDownloads: maxDownloads }, `Max concurrent downloads set to ${maxDownloads}.`);
  });

  const commitSpeedInput = () => {
    const rawVal = Number.parseFloat($('#setting-speed-limit')?.value || '0');
    const unit = $('#setting-speed-unit')?.value || 'KB';
    const cleanVal = Number.isFinite(rawVal) && rawVal > 0 ? rawVal : 0;
    const speedLimitKBps = unit === 'MB' ? Math.round(cleanVal * 1024) : Math.round(cleanVal);
    applySettingsPatch(
      { speedLimitKBps },
      speedLimitKBps > 0
        ? `Speed limit set to ${formatSpeedLimitBadge(speedLimitKBps)}.`
        : 'Speed limit removed (Unlimited).'
    );
  };

  $('#setting-speed-limit')?.addEventListener('change', commitSpeedInput);
  $('#setting-speed-limit')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitSpeedInput();
    }
  });

  $('#setting-speed-unit')?.addEventListener('change', () => {
    syncSettingsView();
  });

  document.querySelectorAll('#speed-limit-presets button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const speedLimitKBps = Number.parseInt(btn.dataset.speedKbps, 10) || 0;
      const unitSelect = $('#setting-speed-unit');
      if (unitSelect) {
        unitSelect.value = speedLimitKBps >= 1024 && speedLimitKBps % 1024 === 0 ? 'MB' : 'KB';
      }
      applySettingsPatch(
        { speedLimitKBps },
        speedLimitKBps > 0
          ? `Speed limit set to ${formatSpeedLimitBadge(speedLimitKBps)}.`
          : 'Speed limit removed (Unlimited).'
      );
    });
  });

  $('#setting-choose-folder')?.addEventListener('click', async () => {
    const folder = await window.linkQueue.chooseDownloadFolder();
    if (folder) {
      state.downloadFolder = folder;
      state.settings.downloadFolder = folder;
      updateFolderBar();
      syncSettingsView();
      setMessage('#settings-message', `Download folder set to ${folder}`, 'success');
    }
  });
}

