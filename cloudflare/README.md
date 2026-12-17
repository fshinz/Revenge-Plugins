# Revenge Plugins · analytics Worker

Privacy-first page-view counter for the GitHub Pages site, plus an admin dashboard.
Runs on Cloudflare's free plan. **No domain required** — `*.workers.dev` is enough.

What is stored per view: UTC day, page path, and an HMAC of IP + user-agent that rotates daily.
No raw IPs, no cookies, no fingerprints, no session data.

---

## 1. Create the database

Cloudflare dashboard → **Storage & Databases → D1 SQL database → Create database**

- Name: `revenge-plugins-analytics`
- Copy the **Database ID** it shows you.

Then open the database → **Console** (query editor) and run the contents of
[`schema.sql`](./schema.sql). It creates the `page_views` table and its indexes.

## 2. Create the Worker

Cloudflare dashboard → **Workers & Pages → Create → Workers → Start with Hello World**

- Worker name: `revenge-plugins-analytics`
- Deploy it once, then **Edit code**, delete the sample, paste the contents of
  [`worker.js`](./worker.js) and **Deploy**.

No build command, no framework preset, no root directory — this is a single-file Worker.

## 3. Bindings and secrets

Worker → **Settings → Variables and Secrets** (older dashboards: **Settings → Variables**):

| Type     | Name                    | Value                                        |
| -------- | ----------------------- | -------------------------------------------- |
| D1       | `DB`                    | the `revenge-plugins-analytics` database     |
| Secret   | `ANALYTICS_HMAC_SECRET` | long random string (`openssl rand -hex 32`)  |
| Secret   | `ADMIN_TOKEN`           | the password you will type in the dashboard  |
| Variable | `SITE_ORIGIN`           | `https://fshinz.github.io`                   |
| Secret   | `LASTFM_API_KEY`        | your Last.fm API key (optional)              |
| Variable | `LASTFM_USER`           | `shins-` — pins the proxy to one user (optional) |

Redeploy after adding them so the bindings take effect.

## 4. Point the site at the Worker

The Worker URL looks like `https://revenge-plugins-analytics.<your-subdomain>.workers.dev`.

- In `docs/index.html`, set `const ANALYTICS_ENDPOINT = "<worker-url>/api/track";`
- In `docs/admin.html`, set `const API_BASE = "<worker-url>";`

Commit and push to `master`; GitHub Actions redeploys the site.

## 5. Open the dashboard

Visit `https://fshinz.github.io/Revenge-Plugins/admin.html`, paste `ADMIN_TOKEN`, done.
The token is kept in `sessionStorage` only, so it is gone when you close the tab.

---

## Optional: harden with Cloudflare Access

If you want an email login instead of a pasted token, create a Zero Trust Access
application for the Worker's hostname (Access can now protect `workers.dev` directly:
Workers → your Worker → **Access** → *Protect this Worker behind Access*), then set:

| Type     | Name                | Value                                        |
| -------- | ------------------- | -------------------------------------------- |
| Variable | `ACCESS_TEAM_DOMAIN`| `https://<your-team>.cloudflareaccess.com`   |
| Variable | `ACCESS_AUD`        | the Access application's AUD tag             |
| Variable | `ADMIN_EMAILS`      | your email address                           |

The Worker then accepts a valid Access JWT *as well as* the bearer token, so the
dashboard keeps working either way.

## Local / CLI deploy (alternative to the dashboard)

```sh
cd cloudflare
npx wrangler d1 create revenge-plugins-analytics        # paste the id into wrangler.toml
npx wrangler d1 execute revenge-plugins-analytics --remote --file=./schema.sql
npx wrangler secret put ANALYTICS_HMAC_SECRET
npx wrangler secret put ADMIN_TOKEN
npx wrangler deploy
```

## Last.fm proxy (currently unused)

> **Status:** Last.fm now answers `Pro Required` (error 33) for `user.getrecenttracks` *and*
> `user.getinfo`, and the old keyless RSS feed returns 404. The live-scrobble widgets were
> therefore removed from the site. The proxy below is kept for anyone with a Pro subscription —
> re-add the widget and it works again. Without Pro, skip the `LASTFM_API_KEY` secret entirely.

The site never holds a Last.fm API key. It calls `GET /api/lastfm?user=<name>&limit=<1-20>` and the
Worker adds the key server-side, caching the response for 60 s.

- Set the `LASTFM_API_KEY` **secret**. Without it the endpoint returns `503` and the music widget
  shows an empty state.
- Set `LASTFM_USER` to pin the proxy to your own profile — otherwise anyone can query any user
  through your key (both are read-only, but pinning keeps your rate limit yours).
- If a key was ever committed to the repo or shipped in the page, treat it as public and create a
  fresh app key at https://www.last.fm/api/account/create — removing it from the code does not
  remove it from git history or from visitors' caches.

## Endpoints

| Method | Path                | Auth                          |
| ------ | ------------------- | ----------------------------- |
| `POST` | `/api/track`        | none (origin-restricted)      |
| `GET`  | `/api/admin/stats`  | `Authorization: Bearer <token>` or Access JWT |
| `GET`  | `/api/lastfm`       | none (key stays server-side)  |
| `GET`  | `/`                 | none, health check            |

## Tests

```sh
node cloudflare/test-worker.mjs       # routes, CORS, auth, last.fm proxy (19 checks)
node cloudflare/test-admin-gate.mjs   # dashboard stays locked on every non-200 path
```

The admin page is public — the security boundary is the Worker's `401`. This test makes sure the
dashboard is only ever revealed by a successful, authenticated JSON response (it used to unlock on
network/CORS errors, which is exactly the bug it now prevents).
