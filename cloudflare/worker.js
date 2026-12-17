// Privacy-first analytics API for Revenge Plugins.
//
// Routes
//   POST /api/track        public, aggregate page-view collection
//   GET  /api/admin/stats  admin endpoint, guarded by a bearer token
//   GET  /                 health check
//
// Settings (Cloudflare dashboard > Worker > Settings > Variables and Secrets):
//   DB                     D1 database binding
//   ANALYTICS_HMAC_SECRET  secret, long random string (hashes the visitor key)
//   ADMIN_TOKEN            secret, the password the admin page asks for
//   SITE_ORIGIN            var, allowed origin, e.g. https://fshinz.github.io
//
// Optional, only if you put Cloudflare Access in front of the Worker later:
//   ACCESS_TEAM_DOMAIN, ACCESS_AUD, ADMIN_EMAILS
//   A valid Access JWT is then accepted in addition to the bearer token.
//
// Nothing here stores raw IP addresses, cookies, or user identifiers.

const DEFAULT_ORIGIN = "https://fshinz.github.io";

function allowedOrigins(env) {
  return String(env.SITE_ORIGIN || DEFAULT_ORIGIN)
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = allowedOrigins(env);
  const allowOrigin = allowed.includes(origin) ? origin : allowed[0];
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
    "Cache-Control": "no-store",
  };
}

function json(request, env, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(request, env), "Content-Type": "application/json; charset=utf-8" },
  });
}

function base64UrlToBytes(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - (normalized.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function decodeJwtPart(value) {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value)));
}

function timingSafeEqual(a, b) {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i];
  return diff === 0;
}

function bearerToken(request) {
  const header = request.headers.get("Authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

async function validateAccessJwt(request, env) {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token || !env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;

  let header, claims;
  try {
    header = decodeJwtPart(parts[0]);
    claims = decodeJwtPart(parts[1]);
  } catch {
    return null;
  }

  const issuer = env.ACCESS_TEAM_DOMAIN.replace(/\/$/, "");
  if (claims.iss !== issuer || !Array.isArray(claims.aud) || !claims.aud.includes(env.ACCESS_AUD)) return null;
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== "number" || claims.exp <= now || (claims.nbf && claims.nbf > now)) return null;
  if (header.alg !== "RS256" || !header.kid) return null;

  const cache = caches.default;
  const jwksUrl = `${issuer}/cdn-cgi/access/certs`;
  const cacheKey = new Request(jwksUrl);
  let jwksResponse = await cache.match(cacheKey);
  if (!jwksResponse) {
    jwksResponse = await fetch(jwksUrl);
    if (!jwksResponse.ok) return null;
    jwksResponse = new Response(jwksResponse.body, {
      headers: { "Cache-Control": "public, max-age=300", "Content-Type": "application/json" },
    });
    await cache.put(cacheKey, jwksResponse.clone());
  }

  let jwks;
  try {
    jwks = await jwksResponse.json();
  } catch {
    return null;
  }
  const jwk = (jwks.keys || []).find((key) => key.kid === header.kid);
  if (!jwk) return null;

  try {
    const publicKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const signature = base64UrlToBytes(parts[2]);
    const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, signature, data);
    if (!valid) return null;
  } catch {
    return null;
  }

  const email = String(claims.email || "").toLowerCase();
  const allowed = String(env.ADMIN_EMAILS || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  if (!email || !allowed.includes(email)) return null;
  return { email };
}

async function identifyAdmin(request, env) {
  // Preferred and simplest: a bearer token set as the ADMIN_TOKEN secret.
  if (env.ADMIN_TOKEN) {
    const provided = bearerToken(request);
    if (provided && timingSafeEqual(provided, env.ADMIN_TOKEN)) return { email: "token" };
  }
  // Optional: Cloudflare Access, if it is set up in front of this Worker.
  return validateAccessJwt(request, env);
}

async function dailyVisitorKey(request, env, day) {
  // Raw IP is used only in-memory to derive an HMAC and is never stored.
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const ua = (request.headers.get("User-Agent") || "").slice(0, 200);
  const secret = env.ANALYTICS_HMAC_SECRET;
  if (!secret) throw new Error("Analytics secret is not configured");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${day}|${ip}|${ua}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function validPath(path) {
  if (typeof path !== "string" || !path.startsWith("/") || path.length > 180) return "/";
  return path.replace(/[\u0000-\u001f\u007f]/g, "").split("?")[0] || "/";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    if (url.pathname === "/api/track" && request.method === "POST") {
      const origin = request.headers.get("Origin");
      if (origin && !allowedOrigins(env).includes(origin)) {
        return json(request, env, { error: "Origin not allowed" }, 403);
      }
      try {
        const body = await request.json();
        const path = validPath(body.path);
        const day = new Date().toISOString().slice(0, 10);
        const visitorHash = await dailyVisitorKey(request, env, day);
        await env.DB.prepare(
          `INSERT INTO page_views (day, path, visitor_hash, views)
           VALUES (?, ?, ?, 1)
           ON CONFLICT(day, path, visitor_hash) DO UPDATE SET views = views + 1`
        )
          .bind(day, path, visitorHash)
          .run();
        return json(request, env, { ok: true });
      } catch {
        return json(request, env, { ok: false }, 503);
      }
    }

    if (url.pathname === "/api/admin/stats" && request.method === "GET") {
      const admin = await identifyAdmin(request, env);
      if (!admin) {
        // Slow down token guessing. Still just a plain 401, no hints.
        await new Promise((resolve) => setTimeout(resolve, 400));
        return json(request, env, { error: "Unauthorized" }, 401);
      }

      const [totals, daily, paths, recent] = await Promise.all([
        env.DB.prepare(
          `SELECT COALESCE(SUM(views), 0) AS totalViews,
           COUNT(DISTINCT day || ':' || visitor_hash) AS uniqueVisitors,
           COUNT(DISTINCT day) AS activeDays FROM page_views`
        ).first(),
        env.DB.prepare(
          `SELECT day, SUM(views) AS views,
           COUNT(DISTINCT visitor_hash) AS uniqueVisitors
           FROM page_views GROUP BY day ORDER BY day DESC LIMIT 30`
        ).all(),
        env.DB.prepare(
          `SELECT path, SUM(views) AS views,
           COUNT(DISTINCT day || ':' || visitor_hash) AS uniqueVisitors
           FROM page_views GROUP BY path ORDER BY views DESC LIMIT 20`
        ).all(),
        env.DB.prepare(
          `SELECT day, SUM(views) AS views
           FROM page_views GROUP BY day ORDER BY day DESC LIMIT 7`
        ).all(),
      ]);

      return json(request, env, {
        admin: admin.email,
        totals: totals || { totalViews: 0, uniqueVisitors: 0, activeDays: 0 },
        daily: daily.results || [],
        popularPages: paths.results || [],
        recent: recent.results || [],
      });
    }

    if (url.pathname === "/api/lastfm" && request.method === "GET") {
      const apiKey = env.LASTFM_API_KEY;
      if (!apiKey) return json(request, env, { error: "Last.fm is not configured" }, 503);

      const configuredUser = String(env.LASTFM_USER || "").trim();
      const user = configuredUser || String(url.searchParams.get("user") || "").trim();
      if (!/^[A-Za-z0-9_.-]{1,64}$/.test(user)) return json(request, env, { error: "Invalid user" }, 400);

      const requestedLimit = Number.parseInt(url.searchParams.get("limit") || "8", 10);
      const limit = String(Math.min(Math.max(Number.isFinite(requestedLimit) ? requestedLimit : 8, 1), 20));

      const upstream = new URL("https://ws.audioscrobbler.com/2.0/");
      upstream.searchParams.set("method", "user.getrecenttracks");
      upstream.searchParams.set("user", user);
      upstream.searchParams.set("api_key", apiKey); // server-side only, never sent to the browser
      upstream.searchParams.set("format", "json");
      upstream.searchParams.set("limit", limit);

      const hasCache = typeof caches !== "undefined" && Boolean(caches.default);
      const cacheKey = new Request(upstream.toString());
      if (hasCache) {
        const hit = await caches.default.match(cacheKey);
        if (hit) {
          return new Response(hit.body, {
            headers: { ...corsHeaders(request, env), "Content-Type": "application/json; charset=utf-8", "X-Cache": "HIT", "Cache-Control": "public, max-age=60" },
          });
        }
      }

      let response;
      try {
        response = await fetch(upstream.toString(), { headers: { "User-Agent": "revenge-plugins-site" } });
      } catch {
        return json(request, env, { error: "Last.fm unreachable" }, 502);
      }
      if (!response.ok) {
        // Surface Last.fm's own reason (e.g. invalid/suspended key) — it is never a secret.
        const text = await response.text().catch(() => "");
        let detail = "";
        try {
          const parsed = JSON.parse(text);
          detail = String(parsed.message || parsed.error || "");
        } catch {
          detail = text.slice(0, 160);
        }
        return json(request, env, { error: `Last.fm returned ${response.status}`, detail }, 502);
      }

      const body = await response.text();
      if (hasCache) {
        await caches.default.put(
          cacheKey,
          new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60" } })
        );
      }
      return new Response(body, {
        headers: { ...corsHeaders(request, env), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=60" },
      });
    }

    if (url.pathname === "/" || url.pathname === "/api") {
      return json(request, env, { ok: true, service: "revenge-plugins-analytics" });
    }

    return json(request, env, { error: "Not found" }, 404);
  },
};
