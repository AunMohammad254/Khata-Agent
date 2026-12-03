import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "bun:test";
import { fakeDb, installFirebaseAdminMock, resetFirebaseMocks } from "../../test/mock-firebase.ts";

installFirebaseAdminMock();

const {
  DEFAULT_AI_RATE_LIMIT_PER_DAY,
  DEFAULT_AI_RATE_LIMIT_PER_MINUTE,
  RateLimitError,
  buildRateLimitHeaders,
  consumeAiRateLimit,
  formatRateLimitMessage,
  getAiRateLimitConfig,
  isUpstreamRateLimitError,
} = await import("../rate-limit.ts");

const prevPerMin = process.env.AI_RATE_LIMIT_PER_MINUTE;
const prevPerDay = process.env.AI_RATE_LIMIT_PER_DAY;

beforeEach(() => {
  resetFirebaseMocks();
  delete process.env.AI_RATE_LIMIT_PER_MINUTE;
  delete process.env.AI_RATE_LIMIT_PER_DAY;
});

afterEach(() => {
  if (prevPerMin === undefined) delete process.env.AI_RATE_LIMIT_PER_MINUTE;
  else process.env.AI_RATE_LIMIT_PER_MINUTE = prevPerMin;
  if (prevPerDay === undefined) delete process.env.AI_RATE_LIMIT_PER_DAY;
  else process.env.AI_RATE_LIMIT_PER_DAY = prevPerDay;
});

describe("AI rate limiter (Firestore transactional fixed windows)", () => {
  it("parses env configuration with safe defaults and invalid-value fallback", () => {
    assert.deepEqual(getAiRateLimitConfig(), {
      perMinute: DEFAULT_AI_RATE_LIMIT_PER_MINUTE,
      perDay: DEFAULT_AI_RATE_LIMIT_PER_DAY,
    });

    process.env.AI_RATE_LIMIT_PER_MINUTE = "25";
    process.env.AI_RATE_LIMIT_PER_DAY = "300";
    assert.deepEqual(getAiRateLimitConfig(), { perMinute: 25, perDay: 300 });

    process.env.AI_RATE_LIMIT_PER_MINUTE = "0";
    process.env.AI_RATE_LIMIT_PER_DAY = "not-a-number";
    assert.deepEqual(getAiRateLimitConfig(), {
      perMinute: DEFAULT_AI_RATE_LIMIT_PER_MINUTE,
      perDay: DEFAULT_AI_RATE_LIMIT_PER_DAY,
    });
  });

  it("enforces per-minute burst limit, resets on next minute, and isolates shops", async () => {
    const t0 = new Date("2026-12-04T10:15:20.000Z");

    const r1 = await consumeAiRateLimit("shop-a", {
      now: t0,
      perMinute: 2,
      perDay: 10,
      dbOverride: fakeDb.asFirestore(),
    });
    assert.equal(r1.minuteRemaining, 1);
    assert.equal(r1.dayRemaining, 9);

    const r2 = await consumeAiRateLimit("shop-a", {
      now: t0,
      perMinute: 2,
      perDay: 10,
      dbOverride: fakeDb.asFirestore(),
    });
    assert.equal(r2.minuteRemaining, 0);
    assert.equal(r2.dayRemaining, 8);

    // 3rd request within same minute fails with 429 and does NOT burn daily quota
    let caught: unknown;
    try {
      await consumeAiRateLimit("shop-a", {
        now: t0,
        perMinute: 2,
        perDay: 10,
        dbOverride: fakeDb.asFirestore(),
      });
    } catch (err) {
      caught = err;
    }
    assert.ok(caught instanceof RateLimitError);
    assert.equal(caught.status, 429);
    assert.equal(caught.meta.window, "minute");
    assert.equal(caught.meta.limit, 2);
    assert.equal(caught.meta.remaining, 0);
    assert.equal(caught.meta.retryAfterSec, 40);

    // Shop B is completely unaffected
    const shopB = await consumeAiRateLimit("shop-b", {
      now: t0,
      perMinute: 2,
      perDay: 10,
      dbOverride: fakeDb.asFirestore(),
    });
    assert.equal(shopB.minuteRemaining, 1);

    // Next minute restores minute quota; daily quota reflects only the 2 accepted calls
    const t1 = new Date("2026-12-04T10:16:01.000Z");
    const r3 = await consumeAiRateLimit("shop-a", {
      now: t1,
      perMinute: 2,
      perDay: 10,
      dbOverride: fakeDb.asFirestore(),
    });
    assert.equal(r3.minuteRemaining, 1);
    assert.equal(r3.dayRemaining, 7);
  });

  it("enforces per-day limit with precedence over minute window and resets on next UTC day", async () => {
    const t0 = new Date("2026-12-04T23:58:00.000Z");
    await consumeAiRateLimit("shop-a", {
      now: t0,
      perMinute: 5,
      perDay: 2,
      dbOverride: fakeDb.asFirestore(),
    });
    const second = await consumeAiRateLimit("shop-a", {
      now: t0,
      perMinute: 5,
      perDay: 2,
      dbOverride: fakeDb.asFirestore(),
    });
    assert.equal(second.window, "day");
    assert.equal(second.remaining, 0);

    let caught: unknown;
    try {
      await consumeAiRateLimit("shop-a", {
        now: t0,
        perMinute: 5,
        perDay: 2,
        dbOverride: fakeDb.asFirestore(),
      });
    } catch (err) {
      caught = err;
    }
    assert.ok(caught instanceof RateLimitError);
    assert.equal(caught.meta.window, "day");
    assert.equal(caught.meta.retryAfterSec, 120);

    // Next UTC day succeeds
    const nextDay = new Date("2026-12-05T00:00:05.000Z");
    const fresh = await consumeAiRateLimit("shop-a", {
      now: nextDay,
      perMinute: 5,
      perDay: 2,
      dbOverride: fakeDb.asFirestore(),
    });
    assert.equal(fresh.dayRemaining, 1);
  });

  it("builds standard rate-limit headers, localized messages, and detects upstream 429s", () => {
    const headers = buildRateLimitHeaders({
      limit: 12,
      remaining: 0,
      resetAt: "2026-12-04T10:16:00.000Z",
      retryAfterSec: 40,
    });
    assert.equal(headers["X-RateLimit-Limit"], "12");
    assert.equal(headers["X-RateLimit-Remaining"], "0");
    assert.equal(headers["Retry-After"], "40");
    assert.ok(Number(headers["X-RateLimit-Reset"]) > 0);

    assert.ok(formatRateLimitMessage({ window: "minute", retryAfterSec: 15 }, "roman").includes("15"));
    assert.ok(formatRateLimitMessage({ window: "minute", retryAfterSec: 15 }, "urdu").includes("15"));
    assert.ok(formatRateLimitMessage({ window: "day", retryAfterSec: 3600 }, "roman").includes("limit"));
    assert.ok(formatRateLimitMessage({ window: "day", retryAfterSec: 3600 }, "urdu").includes("حد"));

    assert.equal(isUpstreamRateLimitError({ status: 429 }), true);
    assert.equal(isUpstreamRateLimitError(new Error("429 RESOURCE_EXHAUSTED")), true);
    assert.equal(isUpstreamRateLimitError(new Error("Network error")), false);
  });
});
