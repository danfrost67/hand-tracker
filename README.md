# Hand Tracker

A fast live-poker hand logger for the phone. Plain HTML/JS, no build step; installs to the iPhone Home Screen and works offline.

## Run locally

```
python -m http.server 8765
```

Open http://localhost:8765.

## Deploy (GitHub Pages)

1. Push this folder to a GitHub repo.
2. Repo → Settings → Pages → Source: *Deploy from a branch*, branch `main`, folder `/ (root)`.
3. Open `https://<username>.github.io/<repo>/` in Safari on the iPhone → Share → **Add to Home Screen**.

When you change any file, bump `CACHE` in `sw.js` so phones pick up the new version (it appears the next time the app is opened).

## Data

Stored on the device in IndexedDB (`sessions`, `hands`). Export CSV from a session's hand list or from Settings.
