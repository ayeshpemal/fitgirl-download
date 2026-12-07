const THEME_STORAGE_KEY = 'linkQueue.theme.v1';

const THEME_PRESETS = {
  obsidian: {
    preset: 'obsidian',
    bg: '#131417',
    surface: '#191a1f',
    elevated: '#202229',
    line: '#2a2d36',
    text: '#eceef2',
    muted: '#8d93a1',
    accent: '#8b7cf6',
    radius: 8,
    density: 'default',
    fontSize: 13
  },
  midnight: {
    preset: 'midnight',
    bg: '#0e131d',
    surface: '#121927',
    elevated: '#182235',
    line: '#28364d',
    text: '#edf3fb',
    muted: '#94a4bc',
    accent: '#6ee7b7',
    radius: 8,
    density: 'default',
    fontSize: 13
  },
  nordic: {
    preset: 'nordic',
    bg: '#171a1f',
    surface: '#1d2128',
    elevated: '#242933',
    line: '#303745',
    text: '#e6eaf0',
    muted: '#919aa8',
    accent: '#60a5fa',
    radius: 6,
    density: 'compact',
    fontSize: 13
  },
  paper: {
    preset: 'paper',
    bg: '#f5f6f8',
    surface: '#ffffff',
    elevated: '#eef0f4',
    line: '#dcdfe6',
    text: '#181a1f',
    muted: '#646b78',
    accent: '#2563eb',
    radius: 8,
    density: 'default',
    fontSize: 13
  }
};

let currentTheme = { ...THEME_PRESETS.obsidian };

function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '');
  if (clean.length !== 6) return { r: 128, g: 128, b: 128 };
  const num = Number.parseInt(clean, 16);
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function getLuminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function applyTheme(theme) {
  currentTheme = { ...THEME_PRESETS.obsidian, ...theme };
  const root = document.documentElement;
  const isLight = getLuminance(currentTheme.bg) > 0.45;
  const accentFg = getLuminance(currentTheme.accent) > 0.42 ? '#0b0e14' : '#ffffff';

  const densityMap = {
    compact: { py: '7px', px: '10px' },
    default: { py: '10px', px: '12px' },
    cozy: { py: '13px', px: '14px' }
  };
  const density = densityMap[currentTheme.density] || densityMap.default;

  root.style.colorScheme = isLight ? 'light' : 'dark';
  root.dataset.themeMode = isLight ? 'light' : 'dark';

  root.style.setProperty('--bg', currentTheme.bg);
  root.style.setProperty('--surface', currentTheme.surface);
  root.style.setProperty('--elevated', currentTheme.elevated);
  root.style.setProperty('--line', currentTheme.line);
  root.style.setProperty('--text', currentTheme.text);
  root.style.setProperty('--muted', currentTheme.muted);
  root.style.setProperty('--accent', currentTheme.accent);
  root.style.setProperty('--accent-fg', accentFg);
  root.style.setProperty('--radius-md', `${currentTheme.radius}px`);
  root.style.setProperty('--radius-sm', `${Math.max(2, currentTheme.radius - 2)}px`);
  root.style.setProperty('--radius-lg', `${Math.min(20, currentTheme.radius + 4)}px`);
  root.style.setProperty('--cell-py', density.py);
  root.style.setProperty('--cell-px', density.px);
  root.style.setProperty('--font-size', `${currentTheme.fontSize}px`);

  try {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(currentTheme));
  } catch {
    // Ignore storage quota errors
  }

  window.linkQueue?.syncTheme?.({
    mode: isLight ? 'light' : 'dark',
    bg: currentTheme.bg
  });

  syncThemeControls();
}

function loadSavedTheme() {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      applyTheme(parsed);
      return;
    }
  } catch {
    // Fallback to default
  }
  applyTheme(THEME_PRESETS.obsidian);
}

function syncThemeControls() {
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === currentTheme.preset);
  });

  ['accent', 'bg', 'surface', 'elevated', 'line', 'text', 'muted'].forEach((key) => {
    const input = document.querySelector(`[data-theme-color="${key}"]`);
    const hexEl = document.querySelector(`[data-theme-hex="${key}"]`);
    if (input) input.value = currentTheme[key];
    if (hexEl) hexEl.textContent = currentTheme[key].toUpperCase();
  });

  const radiusInput = $('#theme-radius');
  const radiusVal = $('#theme-radius-val');
  if (radiusInput) radiusInput.value = String(currentTheme.radius);
  if (radiusVal) radiusVal.textContent = `${currentTheme.radius}px`;

  document.querySelectorAll('#theme-density button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.density === currentTheme.density);
  });

  document.querySelectorAll('#theme-font-size button').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.fontSize) === currentTheme.fontSize);
  });
}

function setThemeDrawerOpen(open) {
  const drawer = $('#theme-drawer');
  const backdrop = $('#theme-backdrop');
  if (!drawer || !backdrop) return;
  drawer.hidden = !open;
  backdrop.hidden = !open;
}

function bindThemeEvents() {
  loadSavedTheme();

  $('#open-theme-drawer')?.addEventListener('click', () => setThemeDrawerOpen(true));
  $('#close-theme-drawer')?.addEventListener('click', () => setThemeDrawerOpen(false));
  $('#theme-backdrop')?.addEventListener('click', () => setThemeDrawerOpen(false));

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('#theme-drawer')?.hidden) {
      setThemeDrawerOpen(false);
    }
  });

  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = THEME_PRESETS[btn.dataset.preset];
      if (preset) applyTheme({ ...preset });
    });
  });

  document.querySelectorAll('[data-theme-color]').forEach((input) => {
    input.addEventListener('input', (event) => {
      const key = event.target.dataset.themeColor;
      applyTheme({ ...currentTheme, preset: 'custom', [key]: event.target.value });
    });
  });

  $('#theme-radius')?.addEventListener('input', (event) => {
    applyTheme({ ...currentTheme, radius: Number(event.target.value) });
  });

  document.querySelectorAll('#theme-density button').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyTheme({ ...currentTheme, density: btn.dataset.density });
    });
  });

  document.querySelectorAll('#theme-font-size button').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyTheme({ ...currentTheme, fontSize: Number(btn.dataset.fontSize) });
    });
  });

  $('#reset-theme')?.addEventListener('click', () => {
    applyTheme({ ...THEME_PRESETS.obsidian });
  });
}

