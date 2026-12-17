// Route tests for cloudflare/worker.js — no Cloudflare account needed.
//   node cloudflare/test-worker.mjs
import worker from "./worker.js";

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => {
  if (ok) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name} ${extra}`); }
};

const rows = [];
const DB = {
  prepare() {
    return {
      bind(day, path, hash) { rows.push({ day, path, hash }); return { run: async () => ({ success: true }) }; },
      first: async () => ({ totalViews: 42, uniqueVisitors: 7, activeDays: 3 }),
      all: async () => ({ results: [] }),
    };
  },
};
const env = { DB, ANALYTICS_HMAC_SECRET: "s3cret", ADMIN_TOKEN: "tok123", SITE_ORIGIN: "https://fshinz.github.io" };
const call = (path, { method = "GET", headers = {}, body, e = env } = {}) =>
  worker.fetch(new Request("https://w.example.workers.dev" + path, { method, headers, body }), e);

/* ---------- health / CORS ---------- */
{
  const r = await call("/");
  check("health endpoint", r.status === 200 && (await r.text()).includes("revenge-plugins-analytics"));
  const o = await call("/api/track", { method: "OPTIONS", headers: { Origin: "https://fshinz.github.io" } });
  check("preflight allows the site origin", o.status === 204 && o.headers.get("Access-Control-Allow-Origin") === "https://fshinz.github.io");
  check("preflight allows Authorization header", (o.headers.get("Access-Control-Allow-Headers") || "").includes("Authorization"));
}

/* ---------- tracking ---------- */
{
  rows.length = 0;
  const r = await call("/api/track", { method: "POST", headers: { Origin: "https://fshinz.github.io", "Content-Type": "application/json" }, body: JSON.stringify({ path: "/plugins?x=1" }) });
  const body = await r.json();
  check("track accepts the site origin", r.status === 200 && body.ok === true);
  check("track strips the query string", rows[0]?.path === "/plugins", `got ${rows[0]?.path}`);
  check("track stores a hash, never an IP", /^[0-9a-f]{64}$/.test(rows[0]?.hash || ""));

  const evil = await call("/api/track", { method: "POST", headers: { Origin: "https://evil.example", "Content-Type": "application/json" }, body: JSON.stringify({ path: "/" }) });
  check("track rejects a foreign origin", evil.status === 403);
}

/* ---------- admin ---------- */
{
  check("admin without a token is 401", (await call("/api/admin/stats")).status === 401);
  check("admin with a wrong token is 401", (await call("/api/admin/stats", { headers: { Authorization: "Bearer nope" } })).status === 401);
  const ok = await call("/api/admin/stats", { headers: { Authorization: "Bearer tok123" } });
  const data = await ok.json();
  check("admin with the right token returns stats", ok.status === 200 && data.totals.totalViews === 42);
}

/* ---------- last.fm proxy ---------- */
{
  const realFetch = globalThis.fetch;
  let seenUrl = "";
  const stubUpstream = async (url) => { seenUrl = String(url); return new Response(JSON.stringify({ recenttracks: { "@attr": { total: "1234" }, track: [] } }), { status: 200 }); };

  const noKey = await call("/api/lastfm");
  check("lastfm without a secret is 503", noKey.status === 503);

  globalThis.fetch = stubUpstream;
  const keyedEnv = { ...env, LASTFM_API_KEY: "SECRET_KEY", LASTFM_USER: "shins-" };
  const r = await call("/api/lastfm?limit=8", { e: keyedEnv });
  const body = await r.text();
  const sent = new URL(seenUrl);
  check("lastfm proxies the call", r.status === 200 && body.includes("1234"));
  check("lastfm sends the key server-side", sent.searchParams.get("api_key") === "SECRET_KEY");
  check("lastfm does NOT leak the key to the browser", !body.includes("SECRET_KEY") && !JSON.stringify([...r.headers]).includes("SECRET_KEY"));
  check("lastfm pins the configured user", sent.searchParams.get("user") === "shins-");

  await call("/api/lastfm?user=someoneelse", { e: keyedEnv });
  check("lastfm ignores a user override when pinned", new URL(seenUrl).searchParams.get("user") === "shins-");

  await call("/api/lastfm?limit=999", { e: keyedEnv });
  check("lastfm clamps the limit to 20", new URL(seenUrl).searchParams.get("limit") === "20");

  const unpinned = { ...env, LASTFM_API_KEY: "SECRET_KEY" };
  check("lastfm rejects a junk user", (await call("/api/lastfm?user=%3Cscript%3E", { e: unpinned })).status === 400);

  globalThis.fetch = async () => new Response(JSON.stringify({ error: 10, message: "Invalid API key" }), { status: 403 });
  const upstreamErr = await call("/api/lastfm", { e: keyedEnv });
  const upstreamErrBody = await upstreamErr.json();
  check("lastfm maps upstream errors to 502", upstreamErr.status === 502);
  check("lastfm passes Last.fm's reason through", upstreamErrBody.detail === "Invalid API key", JSON.stringify(upstreamErrBody));

  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
