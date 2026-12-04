/**
 * Khata Agent ("Munshi") — Audience Load-Testing Suite (k6)
 *
 * Profiles:
 *   1. audience_read_burst: 50-100 VUs testing edge caching, HTML shell, /api/health, and optional authenticated GET /api/customers
 *   2. authenticated_reads: Optional authenticated ledger reads when AUTH_TOKEN is set
 *
 * Usage:
 *   k6 run -e BASE_URL=https://munshi.khata-agent.workers.dev scripts/load-test.k6.js
 *   k6 run -e BASE_URL=https://munshi.khata-agent.workers.dev -e AUTH_TOKEN="<firebase-id-token>" scripts/load-test.k6.js
 */

import http from "k6/http";
import { check, sleep } from "k6";

const BASE_URL = (__ENV.BASE_URL || "https://munshi.khata-agent.workers.dev").replace(/\/+$/, "");
const AUTH_TOKEN = __ENV.AUTH_TOKEN || "";

export const options = {
  scenarios: {
    audience_read_burst: {
      executor: "ramping-vus",
      startVUs: 10,
      stages: [
        { duration: "30s", target: 50 },
        { duration: "60s", target: 100 },
        { duration: "30s", target: 0 },
      ],
      gracefulRampDown: "10s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.005"],
    "http_req_duration{endpoint:health}": ["p(95)<400"],
    "http_req_duration{endpoint:home}": ["p(95)<600"],
    "http_req_duration{endpoint:manifest}": ["p(95)<300"],
    "http_req_duration{endpoint:customers}": ["p(95)<400"],
  },
};

export default function () {
  const homeRes = http.get(`${BASE_URL}/`, {
    tags: { endpoint: "home" },
    headers: { "Accept-Encoding": "br, gzip" },
  });
  check(homeRes, {
    "home status 200": (r) => r.status === 200,
  });

  const manifestRes = http.get(`${BASE_URL}/manifest.json`, {
    tags: { endpoint: "manifest" },
  });
  check(manifestRes, {
    "manifest status 200": (r) => r.status === 200,
  });

  const healthRes = http.get(`${BASE_URL}/api/health`, {
    tags: { endpoint: "health" },
  });
  check(healthRes, {
    "health status 200": (r) => r.status === 200,
  });

  if (AUTH_TOKEN) {
    const customersRes = http.get(`${BASE_URL}/api/customers`, {
      tags: { endpoint: "customers" },
      headers: { Authorization: `Bearer ${AUTH_TOKEN}` },
    });
    check(customersRes, {
      "customers 200 or 304": (r) => r.status === 200 || r.status === 304,
      "customers has Server-Timing": (r) => Boolean(r.headers["Server-Timing"]),
    });
  }

  sleep(0.5);
}
