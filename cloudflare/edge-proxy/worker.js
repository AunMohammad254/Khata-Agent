/**
 * Khata Agent ("Munshi") — Cloudflare Edge Proxy Worker
 *
 * Terminates TLS & serves Brotli at Cloudflare's Pakistan PoPs (KHI/LHE/ISB),
 * edge-caches immutable Next.js static bundles, fonts, and PWA icons, and streams
 * /api/* (including SSE, audio, and photo uploads) directly to Cloud Run without buffering.
 */

const STATIC_IMMUTABLE_PREFIX = "/_next/static/";
const ICON_PREFIX = "/icons/";
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(self), microphone=(self), geolocation=()",
};

function getCacheRule(pathname, method) {
  if (method !== "GET" && method !== "HEAD") {
    return null;
  }
  if (pathname.startsWith("/api/")) {
    return null;
  }
  if (pathname.startsWith(STATIC_IMMUTABLE_PREFIX)) {
    return {
      edgeTtl: 31536000,
      cacheControl: "public, max-age=31536000, immutable",
    };
  }
  if (pathname.startsWith(ICON_PREFIX) || pathname === "/favicon.ico") {
    return {
      edgeTtl: 604800,
      cacheControl: "public, max-age=604800, stale-while-revalidate=86400",
    };
  }
  if (pathname === "/manifest.json" || pathname === "/robots.txt") {
    return {
      edgeTtl: 3600,
      cacheControl: "public, max-age=3600, stale-while-revalidate=86400",
    };
  }
  return null;
}

function withEdgeHeaders(originRes, incomingOrigin, originBase, cacheStatus, cacheControl) {
  const headers = new Headers(originRes.headers);

  // Rewrite origin redirects so clients stay on the Cloudflare edge hostname
  const location = headers.get("location");
  if (location && location.startsWith(originBase)) {
    headers.set("location", incomingOrigin + location.slice(originBase.length));
  }

  if (cacheControl && originRes.status >= 200 && originRes.status < 300) {
    headers.set("Cache-Control", cacheControl);
  }

  headers.set("X-Edge-Cache", cacheStatus);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }

  return new Response(originRes.body, {
    status: originRes.status,
    statusText: originRes.statusText,
    headers,
  });
}

export default {
  async fetch(request, env, ctx) {
    const originBase = (env.ORIGIN_URL || "").replace(/\/+$/, "");
    if (!originBase) {
      console.error(JSON.stringify({ message: "missing_origin_url" }));
      return Response.json({ error: "Edge proxy origin not configured" }, { status: 500 });
    }

    const incomingUrl = new URL(request.url);
    const originUrl = new URL(incomingUrl.pathname + incomingUrl.search, originBase);
    const cacheRule = getCacheRule(incomingUrl.pathname, request.method);

    // 1. Attempt edge cache lookup for GET/HEAD static assets & fonts
    const cache = typeof caches !== "undefined" ? caches.default : null;
    const cacheKey = cacheRule ? new Request(incomingUrl.toString(), { method: "GET" }) : null;

    if (cache && cacheKey && request.method === "GET") {
      try {
        const cached = await cache.match(cacheKey);
        if (cached) {
          const hitHeaders = new Headers(cached.headers);
          hitHeaders.set("X-Edge-Cache", "HIT");
          return new Response(cached.body, {
            status: cached.status,
            statusText: cached.statusText,
            headers: hitHeaders,
          });
        }
      } catch (err) {
        console.error(
          JSON.stringify({
            message: "cache_match_error",
            path: incomingUrl.pathname,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      }
    }

    // 2. Build streaming upstream request to Cloud Run
    const upstreamHeaders = new Headers(request.headers);
    upstreamHeaders.set("Host", originUrl.host);
    upstreamHeaders.set("X-Forwarded-Host", incomingUrl.host);
    upstreamHeaders.set("X-Forwarded-Proto", "https");
    upstreamHeaders.delete("cf-connecting-ip");
    upstreamHeaders.delete("cf-ipcountry");
    upstreamHeaders.delete("cf-ray");
    upstreamHeaders.delete("cf-visitor");

    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    const fetchInit = {
      method: request.method,
      headers: upstreamHeaders,
      body: hasBody ? request.body : undefined,
      redirect: "manual",
    };

    if (cacheRule) {
      fetchInit.cf = {
        cacheEverything: true,
        cacheTtlByStatus: {
          "200-299": cacheRule.edgeTtl,
          "404": 60,
          "500-599": 0,
        },
      };
    } else {
      fetchInit.cf = {
        cacheTtl: 0,
        cacheEverything: false,
      };
    }

    let originRes;
    try {
      originRes = await fetch(originUrl.toString(), fetchInit);
    } catch (err) {
      console.error(
        JSON.stringify({
          message: "origin_fetch_failed",
          method: request.method,
          path: incomingUrl.pathname,
          error: err instanceof Error ? err.message : String(err),
        })
      );
      return Response.json(
        { error: "Upstream origin unavailable. Please retry shortly." },
        { status: 502, headers: { "Retry-After": "2" } }
      );
    }

    const cacheStatus = cacheRule ? "MISS" : "BYPASS";
    const clientRes = withEdgeHeaders(
      originRes,
      incomingUrl.origin,
      originBase,
      cacheStatus,
      cacheRule?.cacheControl
    );

    // 3. Populate edge cache asynchronously for cacheable 200 GET responses
    if (
      cache &&
      cacheKey &&
      request.method === "GET" &&
      clientRes.status === 200 &&
      clientRes.headers.get("vary") !== "*"
    ) {
      ctx.waitUntil(
        cache.put(cacheKey, clientRes.clone()).catch((err) => {
          console.error(
            JSON.stringify({
              message: "cache_put_error",
              path: incomingUrl.pathname,
              error: err instanceof Error ? err.message : String(err),
            })
          );
        })
      );
    }

    return clientRes;
  },
};
