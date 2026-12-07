# Link Queue

Local Windows desktop app (Electron) for extracting, organising, resolving, and downloading direct links that you are authorised to access.

## Features

- **Link Extractor**
  - Fetches a page URL and collects complete HTTP(S) links; relative links are ignored.
  - Optional **Link domain** filter and **Exclude keywords** (comma or new-line separated) to filter out unwanted links.
  - Search and status filtering (`All statuses`, `Available only`, `Final URL ready`, `Completed`, `Excluded`), plus `Select all`, `Clear`, and `Top N` selection helpers.
  - Resolve final download URLs ahead of time or automatically when downloads start.
  - Built-in verification prompt & popup window when a page requires manual human verification or clicking through an intermediary page.

- **Download Queue & Built-in Downloader**
  - Persistent local queue (`queue.json` in Electron `userData`) with sidebar status filters (`All items`, `Ready`, `Queued`, `Downloading`, `Paused`, `Completed`, `Failed`).
  - Built-in multi-threaded byte-range downloader with live progress, transfer speed, and ETA.
  - Per-item and bulk controls: **Download**, **Pause / Pause All**, **Resume**, **Open** in browser, **Save .txt** of final URLs, **Copy** links, **Delete**, and **Show file** in Explorer.
  - Close confirmation dialog when exiting while downloads are active or paused.

- **Completed View**
  - Dedicated log of completed downloads with search, file size, **Show file** shortcut, and **Clear all** (removes app log entries only; downloaded files remain on disk).

- **Download Settings**
  - **Multi-Thread Download**: toggle parallel byte-range connections and configure `1–16` threads per download (default `4`).
  - **Max Concurrent Downloads**: limit simultaneous active downloads from `1–10` (default `3`); additional items wait in the queue.
  - **Download Speed Limit**: cap total bandwidth across active downloads in `KB/s` or `MB/s` with quick presets (`Unlimited`, `512 KB/s`, `1 MB/s`, `5 MB/s`, `10 MB/s`).
  - **Download Folder**: set a default save folder or choose one when downloads start.

- **Theme Customizer**
  - Built-in presets (`Obsidian`, `Midnight`, `Nordic`, `Paper`), custom color pickers for every surface/text/accent token, corner radius slider (`0–16px`), table density (`Compact`, `Default`, `Cozy`), and font size (`12px`, `13px`, `14px`).

## Run & Build

Requires Node.js 22+.

```powershell
npm.cmd install
npm.cmd start
```

To build a portable Windows executable (`dist/`):

```powershell
npm.cmd run build:win
```

The first `npm install` downloads Electron and may need permission to use your Windows npm cache.

## Project Structure

- `src/main.js` — Electron main process, window lifecycle, and IPC wiring
- `src/preload.js` — Context-isolated `window.linkQueue` preload bridge
- `src/ipc/` — IPC handlers for downloads, queue, settings, and verification
- `src/services/` — Link extractor, final-URL resolver, multi-thread downloader, queue store, and settings store
- `src/renderer/` — UI markup, theme system, and view controllers (`extractor`, `queue`, `completed`, `settings`, `verification`)

The app does not bypass logins, CAPTCHAs, DRM, rate limits, or other access controls.
