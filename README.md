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

## Optional analytics

`cloudflare/` holds an optional, privacy-first page-view counter plus a private admin
dashboard (`/admin.html`). It is **off by default**: `ANALYTICS_ENDPOINT` in `docs/index.html`
is empty, so the live site makes no analytics request at all.

To turn it on, follow [`cloudflare/README.md`](./cloudflare/README.md) — free Cloudflare plan,
no custom domain needed, then set the Worker URL in `docs/index.html` and `docs/admin.html`.
