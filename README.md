# Link Queue

Local Windows desktop app for organising direct download links that you are authorised to access.

## What it does

- Fetches a page URL and collects only complete HTTP(S) links already present in its download/intermediary pages; relative links are ignored. Optionally filter extracted links by domain.
- Excludes a result when its URL or visible link text contains one of your keywords.
- Lets you select extracted links and keeps them in a persistent local queue.
- Opens selected direct URLs in the default browser. With the Neat Download Manager browser extension enabled, NDM can capture those requests.
- Keeps `Ready`, `Queued in NDM`, and manually confirmed `Complete` states locally.

## Run it

Requires Node.js 22+.

```powershell
npm.cmd install
npm.cmd start
```

The first `npm install` downloads Electron and may need permission to use your Windows npm cache.

Before sending links, ensure the NDM browser extension is enabled in the browser that opens links from this app.

## NDM status sync

NDM has no documented public API for adding jobs or reporting progress. The current version therefore uses browser handoff and tracks the queue locally. A future optional Windows-only adapter can read NDM's local job database in read-only mode and map its job state to the queue; it should remain opt-in because the database location/schema is undocumented and may change.

The app does not bypass logins, CAPTCHAs, DRM, rate limits, or other access controls.
