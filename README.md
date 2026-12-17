# fshinz plugins

This repo contains my own plugins for Revenge, plus the plugin catalog website hosted on GitHub Pages.

## How to install?

Paste a plugin URL into the Plugins page of Revenge, following a basic format of:

```
https://fshinz.github.io/Revenge-Plugins/PLUGIN_NAME
```

For example:

```
https://fshinz.github.io/Revenge-Plugins/BetterInbox
```

## The website

The site lives in `docs/` and is deployed by GitHub Actions — no custom domain and no external
services required.

- `docs/index.html` — the catalog homepage (loads `index.json`)
- `docs/plugin.html` — the per-plugin page template

Every push to `master` runs `.github/workflows/deploy.yml`, which:

1. Installs dependencies with pnpm.
2. Runs `node build.mjs`, which bundles every folder in `plugins/` into `dist/<PluginName>/`
   (`index.js`, a hashed `manifest.json`, and the plugin page) and writes a versioned
   `dist/index.json` catalog.
3. Publishes `dist/` to the `gh-pages` branch, which GitHub Pages serves at
   `https://fshinz.github.io/Revenge-Plugins/`.

Because hosting is static, the site is fully client-side: the catalog refreshes itself from
`index.json` (manual **Refresh** button, every five minutes, and when a visitor returns to the tab).
No visitor data, cookies, analytics service, or backend is involved.

## Adding a plugin

1. Create `plugins/YourPlugin/manifest.json` with at least `name`, `description`, `authors`
   and `main`.
2. Add the source under `plugins/YourPlugin/src/`.
3. Push to `master` — the workflow builds and deploys it, and it shows up in the catalog
   automatically.

## Local build

```sh
pnpm install
node build.mjs
```

The output is written to `dist/`, which you can serve with any static file server.

## Notes

- `.nojekyll` files are kept so GitHub Pages serves the files as-is, without Jekyll processing.
- The GitHub Pages source should stay set to the `gh-pages` branch.

## Analytics (private, on by default)

The site counts page views with a small Worker in [`cloudflare/`](./cloudflare) — free
Cloudflare plan, no custom domain needed.

- **Public site** posts one view per page load to
  `https://revenge-plugins-analytics.fshinz.workers.dev/api/track`.
- **Private dashboard** lives at
  [`/admin.html`](https://fshinz.github.io/Revenge-Plugins/admin.html) and opens only with the
  `ADMIN_TOKEN` secret. Nothing is rendered on any failed or unauthorised request.

What a view stores: the UTC day, the page path, and an HMAC of (day + IP + user-agent) that
rotates every day. No raw IP addresses, no cookies, no fingerprints, no session data — which is
why the dashboard shows "unique visitors" but never an IP.

To turn analytics off completely, set `ANALYTICS_ENDPOINT = ""` in `docs/index.html` (the
beacon then makes no request at all) and optionally set `API_BASE = ""` in `docs/admin.html`.

### Last.fm

The site no longer shows live scrobbles: Last.fm now requires a **Pro subscription** for the
`user.getrecenttracks` and `user.getinfo` methods (error 33), and its old keyless RSS feed is gone
(404). The Music page links to the profile instead.

No key ever lives in the page. A `GET /api/lastfm` proxy exists in the Worker and reads the
`LASTFM_API_KEY` secret server-side (plus a 60 s cache), so a Pro key would work without exposing
anything — a static site cannot hide a key, private repo or not.

Setup, bindings and troubleshooting are documented in [`cloudflare/README.md`](./cloudflare/README.md).
