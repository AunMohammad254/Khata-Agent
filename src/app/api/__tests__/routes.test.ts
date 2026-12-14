import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "bun:test";
import { installFirebaseAdminMock, resetFirebaseMocks } from "../../../test/mock-firebase.ts";

installFirebaseAdminMock();

const { POST: postAgent } = await import("../agent/route.ts");
const { GET: getCustomers } = await import("../customers/route.ts");
const { GET: getCustomerById, PATCH: patchCustomerById } = await import("../customers/[id]/route.ts");
const { POST: postDemoSeed } = await import("../demo/seed/route.ts");
const { POST: postLedgerImport } = await import("../ledger/import/route.ts");
const { POST: postUndoTransaction } = await import("../transactions/undo/route.ts");
const { GET: getAdminOverview } = await import("../admin/overview/route.ts");
const { GET: getAdminShops } = await import("../admin/shops/route.ts");
const { PATCH: patchAdminShop } = await import("../admin/shops/[shopId]/route.ts");
const { GET: getAdminAudit } = await import("../admin/audit/route.ts");
const { GET: getHealth } = await import("../health/route.ts");
const { POST: postVitals } = await import("../vitals/route.ts");
const { clearAdminOverviewCache } = await import("@/lib/admin-service");
const { invalidateShopStatusCache } = await import("@/lib/auth-server");

const prevMock = process.env.MUNSHI_MOCK_AI;
const prevAllowEmails = process.env.ADMIN_ALLOWLIST_EMAILS;
const prevPerMin = process.env.AI_RATE_LIMIT_PER_MINUTE;
const prevPerDay = process.env.AI_RATE_LIMIT_PER_DAY;

beforeEach(() => {
  resetFirebaseMocks();
  clearAdminOverviewCache();
  invalidateShopStatusCache();
  process.env.MUNSHI_MOCK_AI = "true";
  process.env.ADMIN_ALLOWLIST_EMAILS = "aunmohammad254@gmail.com";
  delete process.env.AI_RATE_LIMIT_PER_MINUTE;
  delete process.env.AI_RATE_LIMIT_PER_DAY;
});

afterEach(() => {
  if (prevMock === undefined) delete process.env.MUNSHI_MOCK_AI;
  else process.env.MUNSHI_MOCK_AI = prevMock;
  if (prevAllowEmails === undefined) delete process.env.ADMIN_ALLOWLIST_EMAILS;
  else process.env.ADMIN_ALLOWLIST_EMAILS = prevAllowEmails;
  if (prevPerMin === undefined) delete process.env.AI_RATE_LIMIT_PER_MINUTE;
  else process.env.AI_RATE_LIMIT_PER_MINUTE = prevPerMin;
  if (prevPerDay === undefined) delete process.env.AI_RATE_LIMIT_PER_DAY;
  else process.env.AI_RATE_LIMIT_PER_DAY = prevPerDay;
});

function authHeaders(token = "shop-token-a", extra?: Record<string, string>) {
  return { Authorization: `Bearer ${token}`, ...extra };
}

describe("Shop & Agent API routes", () => {
  it("enforces 401 when unauthenticated on all shop routes", async () => {
    const r1 = await getCustomers(new Request("http://localhost/api/customers"));
    assert.equal(r1.status, 401);
    const r2 = await postAgent(new Request("http://localhost/api/agent", { method: "POST" }));
    assert.equal(r2.status, 401);
    const r3 = await postDemoSeed(new Request("http://localhost/api/demo/seed", { method: "POST" }));
    assert.equal(r3.status, 401);
    const r4 = await postLedgerImport(
      new Request("http://localhost/api/ledger/import", { method: "POST" })
    );
    assert.equal(r4.status, 401);
  });

  it("seeds demo shop, lists customers, reads & patches customer detail, and enforces cross-shop 404", async () => {
    const seedRes = await postDemoSeed(
      new Request("http://localhost/api/demo/seed", {
        method: "POST",
        headers: authHeaders("shop-token-a"),
      })
    );
    assert.equal(seedRes.status, 200);
    const seeded = await seedRes.json();
    assert.equal(seeded.customers.length, 6);

    const listRes = await getCustomers(
      new Request("http://localhost/api/customers", { headers: authHeaders("shop-token-a") })
    );
    assert.equal(listRes.status, 200);
    assert.equal(
      listRes.headers.get("Cache-Control"),
      "private, max-age=15, stale-while-revalidate=30"
    );
    const etag = listRes.headers.get("ETag");
    assert.ok(etag && etag.startsWith('W/"'));
    assert.ok(listRes.headers.get("Server-Timing")?.includes("auth;dur="));
    assert.ok(listRes.headers.get("Server-Timing")?.includes("db;dur="));

    // Matching If-None-Match returns 304 Not Modified
    const notModifiedRes = await getCustomers(
      new Request("http://localhost/api/customers", {
        headers: authHeaders("shop-token-a", { "If-None-Match": etag }),
      })
    );
    assert.equal(notModifiedRes.status, 304);
    assert.equal(notModifiedRes.headers.get("ETag"), etag);
    assert.equal(await notModifiedRes.text(), "");

    const targetId = seeded.customers[0].id;
    const detailRes = await getCustomerById(
      new Request(`http://localhost/api/customers/${targetId}?tone=firm`, {
        headers: authHeaders("shop-token-a"),
      }),
      { params: Promise.resolve({ id: targetId }) }
    );
    assert.equal(detailRes.status, 200);
    assert.ok(detailRes.headers.get("Server-Timing")?.includes("db;dur="));
    const detail = await detailRes.json();
    assert.equal(detail.reminder.tone, "firm");

    // Shop B gets 404 on Shop A's customer
    const crossShop = await getCustomerById(
      new Request(`http://localhost/api/customers/${targetId}`, {
        headers: authHeaders("shop-token-b"),
      }),
      { params: Promise.resolve({ id: targetId }) }
    );
    assert.equal(crossShop.status, 404);

    // PATCH phone
    const badPatch = await patchCustomerById(
      new Request(`http://localhost/api/customers/${targetId}`, {
        method: "PATCH",
        headers: authHeaders("shop-token-a", { "content-type": "application/json" }),
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: targetId }) }
    );
    assert.equal(badPatch.status, 400);

    const okPatch = await patchCustomerById(
      new Request(`http://localhost/api/customers/${targetId}`, {
        method: "PATCH",
        headers: authHeaders("shop-token-a", { "content-type": "application/json" }),
        body: JSON.stringify({ phone: "03009998888" }),
      }),
      { params: Promise.resolve({ id: targetId }) }
    );
    assert.equal(okPatch.status, 200);
  });

  it("handles JSON text, multipart audio/image, empty 400, and ledger photo import", async () => {
    await postDemoSeed(
      new Request("http://localhost/api/demo/seed", {
        method: "POST",
        headers: authHeaders("shop-token-a"),
      })
    );

    // Empty body -> 400
    const emptyRes = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-a", { "content-type": "application/json" }),
        body: JSON.stringify({ text: "   " }),
      })
    );
    assert.equal(emptyRes.status, 400);

    // JSON multi-action command
    const jsonRes = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-a", { "content-type": "application/json" }),
        body: JSON.stringify({
          text: "Ali ne 300 wapas diye aur 200 ka aata le gaya",
          language: "roman",
        }),
      })
    );
    assert.equal(jsonRes.status, 200);
    const jsonBody = await jsonRes.json();
    assert.equal(jsonBody.actions.length, 2);

    // Multipart audio upload
    const audioForm = new FormData();
    audioForm.append("audio", new File([new Uint8Array([1, 2, 3, 4])], "voice.webm", { type: "audio/webm" }));
    audioForm.append("text", "Ahmed Doodh Wala ne 500 ka doodh liya");
    const audioRes = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-a"),
        body: audioForm,
      })
    );
    assert.equal(audioRes.status, 200);

    // Multipart image extraction
    const imgForm = new FormData();
    imgForm.append("image", new File([new Uint8Array([1, 2, 3])], "khata.jpg", { type: "image/jpeg" }));
    imgForm.append("language", "urdu");
    const imgRes = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-a"),
        body: imgForm,
      })
    );
    assert.equal(imgRes.status, 200);
    const imgBody = await imgRes.json();
    assert.equal(imgBody.extractedRows.length, 2);

    // Import extracted rows
    const badImport = await postLedgerImport(
      new Request("http://localhost/api/ledger/import", {
        method: "POST",
        headers: authHeaders("shop-token-a", { "content-type": "application/json" }),
        body: JSON.stringify({ rows: [] }),
      })
    );
    assert.equal(badImport.status, 400);

    const okImport = await postLedgerImport(
      new Request("http://localhost/api/ledger/import", {
        method: "POST",
        headers: authHeaders("shop-token-a", { "content-type": "application/json" }),
        body: JSON.stringify({ rows: imgBody.extractedRows }),
      })
    );
    assert.equal(okImport.status, 200);
  });

  it("enforces per-shop AI rate limits with 429, Retry-After headers, text length cap, and audit telemetry", async () => {
    process.env.AI_RATE_LIMIT_PER_MINUTE = "2";
    process.env.AI_RATE_LIMIT_PER_DAY = "10";

    await postDemoSeed(
      new Request("http://localhost/api/demo/seed", {
        method: "POST",
        headers: authHeaders("shop-token-a"),
      })
    );

    // Oversized text -> 400 and should NOT consume rate-limit quota
    const tooLong = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-a", { "content-type": "application/json" }),
        body: JSON.stringify({ text: "a".repeat(1501) }),
      })
    );
    assert.equal(tooLong.status, 400);

    // First 2 requests succeed with X-RateLimit-* headers
    const r1 = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-a", { "content-type": "application/json" }),
        body: JSON.stringify({ text: "Ahmed ne 500 ka doodh liya", language: "roman" }),
      })
    );
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get("X-RateLimit-Limit"), "2");
    assert.equal(r1.headers.get("X-RateLimit-Remaining"), "1");

    const r2 = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-a", { "content-type": "application/json" }),
        body: JSON.stringify({ text: "Ahmed ne 500 ka doodh liya", language: "urdu" }),
      })
    );
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get("X-RateLimit-Remaining"), "0");

    // 3rd request is rejected with 429 + Retry-After + localized Urdu error
    const r3 = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-a", { "content-type": "application/json" }),
        body: JSON.stringify({ text: "Ahmed ne 500 ka doodh liya", language: "urdu" }),
      })
    );
    assert.equal(r3.status, 429);
    assert.ok(Number(r3.headers.get("Retry-After")) >= 1);
    assert.equal(r3.headers.get("X-RateLimit-Remaining"), "0");
    const body3 = await r3.json();
    assert.equal(body3.code, "RATE_LIMITED");
    assert.ok(body3.error.includes("سیکنڈ"));

    // Shop B is isolated and still allowed
    const shopB = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-b", { "content-type": "application/json" }),
        body: JSON.stringify({ text: "Ahmed ne 500 ka doodh liya", language: "roman" }),
      })
    );
    assert.equal(shopB.status, 200);

    // Admin overview & audit logs reflect RATE_LIMITED event
    const ovRes = await getAdminOverview(
      new Request("http://localhost/api/admin/overview?days=7", {
        headers: authHeaders("admin-token"),
      })
    );
    const ov = await ovRes.json();
    assert.equal(ov.totals.rateLimitedRequests, 1);

    const auditRes = await getAdminAudit(
      new Request("http://localhost/api/admin/audit?status=error", {
        headers: authHeaders("admin-token"),
      })
    );
    const audit = await auditRes.json();
    assert.equal(audit.logs[0].errorCode, "RATE_LIMITED");
  });

  it("handles POST /api/transactions/undo (401, successful undo with delta & Server-Timing, empty undo)", async () => {
    // 401 when unauthenticated
    const unauth = await postUndoTransaction(
      new Request("http://localhost/api/transactions/undo", { method: "POST" })
    );
    assert.equal(unauth.status, 401);

    // Empty shop -> undone: false
    const emptyUndo = await postUndoTransaction(
      new Request("http://localhost/api/transactions/undo", {
        method: "POST",
        headers: authHeaders("shop-token-a", { "content-type": "application/json" }),
        body: JSON.stringify({ language: "urdu" }),
      })
    );
    assert.equal(emptyUndo.status, 200);
    assert.ok(emptyUndo.headers.get("Server-Timing")?.includes("auth;dur="));
    assert.ok(emptyUndo.headers.get("Server-Timing")?.includes("db;dur="));
    assert.ok(emptyUndo.headers.get("Server-Timing")?.includes("total;dur="));
    const emptyBody = await emptyUndo.json();
    assert.equal(emptyBody.ok, true);
    assert.equal(emptyBody.undone, false);
    assert.equal(emptyBody.reply, emptyBody.replyUrdu);

    // Seed shop and record a Rs 500 credit via agent, then undo deterministically
    await postDemoSeed(
      new Request("http://localhost/api/demo/seed", {
        method: "POST",
        headers: authHeaders("shop-token-a"),
      })
    );
    const addRes = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-a", { "content-type": "application/json" }),
        body: JSON.stringify({ text: "Ahmed Doodh Wala ne 500 ka doodh liya", language: "roman" }),
      })
    );
    assert.equal(addRes.status, 200);

    const undoRes = await postUndoTransaction(
      new Request("http://localhost/api/transactions/undo", {
        method: "POST",
        headers: authHeaders("shop-token-a", { "content-type": "application/json" }),
        body: JSON.stringify({ language: "roman" }),
      })
    );
    assert.equal(undoRes.status, 200);
    const timing = undoRes.headers.get("Server-Timing") || "";
    assert.ok(timing.includes("auth;dur=") && timing.includes("db;dur=") && timing.includes("total;dur="));
    const undoBody = await undoRes.json();
    assert.equal(undoBody.ok, true);
    assert.equal(undoBody.undone, true);
    assert.equal(undoBody.action.tool, "undo_last");
    assert.equal(undoBody.action.amount, 500);
    assert.equal(undoBody.customer.name, "Ahmed Doodh Wala");
    assert.equal(undoBody.customer.balance, 1700);
    assert.equal(undoBody.summaryDelta.balanceDelta, -500);
    assert.equal(undoBody.summaryDelta.todayCreditDelta, -500);
    assert.equal(undoBody.summaryDelta.todayVasooliDelta, 0);
    assert.ok(undoBody.replyUrdu.includes("500"));
    assert.ok(undoBody.replyRoman.includes("500"));
  });

  it("enforces Content-Length 413 pre-check, MIME allowlist 400, codec-suffixed MIME, and Server-Timing on /api/agent", async () => {
    await postDemoSeed(
      new Request("http://localhost/api/demo/seed", {
        method: "POST",
        headers: authHeaders("shop-token-a"),
      })
    );

    // Oversized JSON Content-Length (> 16KB) -> 413 before buffering/parsing body
    const jsonWithBigHeader = {
      headers: {
        get(name: string) {
          const k = name.toLowerCase();
          if (k === "authorization") return "Bearer shop-token-a";
          if (k === "content-type") return "application/json";
          if (k === "content-length") return String(20 * 1024);
          return null;
        },
      },
      text() {
        throw new Error("Should not buffer body when Content-Length exceeds limit");
      },
      json() {
        throw new Error("Should not parse JSON when Content-Length exceeds limit");
      },
    } as unknown as Request;
    const tooBigJson = await postAgent(jsonWithBigHeader);
    assert.equal(tooBigJson.status, 413);
    assert.ok(tooBigJson.headers.get("Server-Timing")?.includes("total;dur="));

    // Oversized JSON payload even without Content-Length header (> 16KB) -> 413
    const tooBigJsonBody = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-a", { "content-type": "application/json" }),
        body: JSON.stringify({ text: "x".repeat(17 * 1024) }),
      })
    );
    assert.equal(tooBigJsonBody.status, 413);

    // Oversized multipart Content-Length (> 3MB) -> 413 before buffering formData()
    const multipartWithBigHeader = {
      headers: {
        get(name: string) {
          const k = name.toLowerCase();
          if (k === "authorization") return "Bearer shop-token-a";
          if (k === "content-type") return "multipart/form-data; boundary=----test";
          if (k === "content-length") return String(4 * 1024 * 1024);
          return null;
        },
      },
      formData() {
        throw new Error("Should not buffer formData when Content-Length exceeds limit");
      },
    } as unknown as Request;
    const tooBigMultipart = await postAgent(multipartWithBigHeader);
    assert.equal(tooBigMultipart.status, 413);

    // Invalid audio MIME -> 400
    const badAudioForm = new FormData();
    badAudioForm.append(
      "audio",
      new File([new Uint8Array([1, 2, 3])], "clip.pdf", { type: "application/pdf" })
    );
    const badAudioRes = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-a"),
        body: badAudioForm,
      })
    );
    assert.equal(badAudioRes.status, 400);

    // Invalid image MIME -> 400
    const badImgForm = new FormData();
    badImgForm.append(
      "image",
      new File([new Uint8Array([1, 2, 3])], "note.svg", { type: "image/svg+xml" })
    );
    const badImgRes = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-a"),
        body: badImgForm,
      })
    );
    assert.equal(badImgRes.status, 400);

    // Valid codec-suffixed audio MIME ("audio/webm;codecs=opus") -> 200 + Server-Timing
    const opusForm = new FormData();
    opusForm.append(
      "audio",
      new File([new Uint8Array([1, 2, 3, 4])], "voice.webm", { type: "audio/webm;codecs=opus" })
    );
    opusForm.append("text", "Ahmed Doodh Wala ne 500 ka doodh liya");
    const opusRes = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-a"),
        body: opusForm,
      })
    );
    assert.equal(opusRes.status, 200);
    const agentTiming = opusRes.headers.get("Server-Timing") || "";
    assert.ok(
      agentTiming.includes("auth;dur=") &&
        agentTiming.includes("ai;dur=") &&
        agentTiming.includes("total;dur=")
    );
  });
});

describe("Admin API routes & suspension enforcement", () => {
  it("blocks non-admin with 403 and unauthenticated with 401", async () => {
    const unauth = await getAdminOverview(new Request("http://localhost/api/admin/overview"));
    assert.equal(unauth.status, 401);

    const forbidden = await getAdminOverview(
      new Request("http://localhost/api/admin/overview", { headers: authHeaders("shop-token-a") })
    );
    assert.equal(forbidden.status, 403);

    const forbiddenShops = await getAdminShops(
      new Request("http://localhost/api/admin/shops", { headers: authHeaders("shop-token-a") })
    );
    assert.equal(forbiddenShops.status, 403);

    const forbiddenAudit = await getAdminAudit(
      new Request("http://localhost/api/admin/audit", { headers: authHeaders("shop-token-a") })
    );
    assert.equal(forbiddenAudit.status, 403);
  });

  it("allows dual-factor admin to inspect overview, audit logs, and suspend a shop (blocking subsequent shop calls with 403)", async () => {
    await postDemoSeed(
      new Request("http://localhost/api/demo/seed", {
        method: "POST",
        headers: authHeaders("shop-token-a"),
      })
    );

    const ovRes = await getAdminOverview(
      new Request("http://localhost/api/admin/overview?days=7", {
        headers: authHeaders("admin-token"),
      })
    );
    assert.equal(ovRes.status, 200);
    const ov = await ovRes.json();
    assert.equal(ov.totalShops, 1);

    const shopsRes = await getAdminShops(
      new Request("http://localhost/api/admin/shops?search=Bismillah", {
        headers: authHeaders("admin-token"),
      })
    );
    assert.equal(shopsRes.status, 200);
    const shops = await shopsRes.json();
    assert.equal(shops.total, 1);

    // Invalid status -> 400
    const badSuspend = await patchAdminShop(
      new Request("http://localhost/api/admin/shops/shop-a", {
        method: "PATCH",
        headers: authHeaders("admin-token", { "content-type": "application/json" }),
        body: JSON.stringify({ status: "deleted" }),
      }),
      { params: Promise.resolve({ shopId: "shop-a" }) }
    );
    assert.equal(badSuspend.status, 400);

    // Warm shop status TTL cache with active shop-a before suspending
    const activeBefore = await getCustomers(
      new Request("http://localhost/api/customers", { headers: authHeaders("shop-token-a") })
    );
    assert.equal(activeBefore.status, 200);

    // Suspend shop-a -> must invalidate shop status cache immediately
    const suspendRes = await patchAdminShop(
      new Request("http://localhost/api/admin/shops/shop-a", {
        method: "PATCH",
        headers: authHeaders("admin-token", { "content-type": "application/json" }),
        body: JSON.stringify({ status: "suspended" }),
      }),
      { params: Promise.resolve({ shopId: "shop-a" }) }
    );
    assert.equal(suspendRes.status, 200);

    // Suspended shop-a is immediately blocked with 403 (cache invalidated!)
    const blockedShop = await getCustomers(
      new Request("http://localhost/api/customers", { headers: authHeaders("shop-token-a") })
    );
    assert.equal(blockedShop.status, 403);

    // Audit log records the suspension action
    const auditRes = await getAdminAudit(
      new Request("http://localhost/api/admin/audit?kind=admin_action", {
        headers: authHeaders("admin-token"),
      })
    );
    assert.equal(auditRes.status, 200);
    const audit = await auditRes.json();
    assert.equal(audit.logs[0].action, "suspend_shop");
  });
});

describe("Operational health & RUM Web Vitals endpoints", () => {
  it("serves GET /api/health with 200 and no-store, and validates POST /api/vitals", async () => {
    const healthRes = await getHealth();
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get("Cache-Control"), "no-store");
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.status, "ready");

    const okVital = await postVitals(
      new Request("http://localhost/api/vitals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "LCP",
          value: 1420,
          rating: "good",
          path: "/",
          effectiveType: "3g",
        }),
      })
    );
    assert.equal(okVital.status, 204);

    const badMetric = await postVitals(
      new Request("http://localhost/api/vitals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "UNKNOWN_METRIC", value: 100 }),
      })
    );
    assert.equal(badMetric.status, 400);

    const oversized = await postVitals(
      new Request("http://localhost/api/vitals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "LCP", value: 100, path: "a".repeat(2200) }),
      })
    );
    assert.equal(oversized.status, 413);
  });

  it("streams progressive SSE events (stage, transcript, action, done) when Accept: text/event-stream is sent", async () => {
    await postDemoSeed(
      new Request("http://localhost/api/demo/seed", {
        method: "POST",
        headers: authHeaders("shop-token-a"),
      })
    );

    const sseRes = await postAgent(
      new Request("http://localhost/api/agent", {
        method: "POST",
        headers: authHeaders("shop-token-a", {
          "content-type": "application/json",
          accept: "text/event-stream, application/json",
        }),
        body: JSON.stringify({
          text: "Ahmed Doodh Wala ne 500 ka doodh udhaar liya",
          language: "roman",
          sessionId: "sse-test-1",
        }),
      })
    );

    assert.equal(sseRes.status, 200);
    assert.ok((sseRes.headers.get("content-type") || "").includes("text/event-stream"));
    assert.equal(sseRes.headers.get("x-accel-buffering"), "no");

    const raw = await sseRes.text();
    const events = raw
      .split(/\r?\n\r?\n/)
      .filter((frame) => frame.trim().length > 0)
      .map((frame) => {
        const dataLine = frame
          .split(/\r?\n/)
          .find((l) => l.startsWith("data:"));
        return dataLine ? JSON.parse(dataLine.slice(5).trim()) : null;
      })
      .filter(Boolean);

    assert.ok(events.some((e) => e.type === "stage" && e.stage === "understanding"));
    assert.ok(events.some((e) => e.type === "action" && e.action?.tool === "add_credit"));
    const doneEvent = events.find((e) => e.type === "done");
    assert.ok(doneEvent);
    assert.equal(doneEvent.response.sessionId, "sse-test-1");
    assert.ok(doneEvent.response.actions.length >= 1);
  });
});
