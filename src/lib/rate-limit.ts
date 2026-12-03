import { Timestamp, type Firestore } from "firebase-admin/firestore";
import { getAdminDb } from "./firebase-admin";
import type { ScriptLanguage } from "./types";

export const DEFAULT_AI_RATE_LIMIT_PER_MINUTE = 12;
export const DEFAULT_AI_RATE_LIMIT_PER_DAY = 150;

export type RateLimitWindow = "minute" | "day";

export interface RateLimitMeta {
  window: RateLimitWindow;
  limit: number;
  remaining: number;
  retryAfterSec: number;
  resetAt: string;
}

export interface RateLimitResult {
  window: RateLimitWindow;
  limit: number;
  remaining: number;
  resetAt: string;
  minuteLimit: number;
  minuteRemaining: number;
  dayLimit: number;
  dayRemaining: number;
}

export class RateLimitError extends Error {
  readonly status = 429;
  readonly meta: RateLimitMeta;

  constructor(message: string, meta: RateLimitMeta) {
    super(message);
    this.name = "RateLimitError";
    this.meta = meta;
  }
}

function parsePositiveIntEnv(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.floor(parsed);
}

export function getAiRateLimitConfig(): { perMinute: number; perDay: number } {
  return {
    perMinute: parsePositiveIntEnv(
      process.env.AI_RATE_LIMIT_PER_MINUTE,
      DEFAULT_AI_RATE_LIMIT_PER_MINUTE
    ),
    perDay: parsePositiveIntEnv(
      process.env.AI_RATE_LIMIT_PER_DAY,
      DEFAULT_AI_RATE_LIMIT_PER_DAY
    ),
  };
}

export function formatRateLimitMessage(
  meta: Pick<RateLimitMeta, "window" | "retryAfterSec">,
  language: ScriptLanguage
): string {
  if (meta.window === "day") {
    return language === "urdu"
      ? "آج کی AI حد مکمل ہو گئی ہے۔ برائے مہربانی کل دوبارہ کوشش کریں۔"
      : "Aaj ki AI limit poori ho gayi hai. Baraye meherbani kal dobara koshish karein.";
  }
  const secs = Math.max(1, Math.ceil(meta.retryAfterSec));
  return language === "urdu"
    ? `بہت زیادہ درخواستیں آ گئیں۔ برائے مہربانی ${secs} سیکنڈ بعد دوبارہ کوشش کریں۔`
    : `Bohat zyada requests aa gayi hain. Baraye meherbani ${secs} second baad dobara koshish karein.`;
}

export function buildRateLimitHeaders(
  info: Pick<RateLimitMeta, "limit" | "remaining" | "resetAt"> & { retryAfterSec?: number }
): Record<string, string> {
  const resetEpochSec = Math.ceil(new Date(info.resetAt).getTime() / 1000);
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(info.limit),
    "X-RateLimit-Remaining": String(Math.max(0, info.remaining)),
    "X-RateLimit-Reset": String(resetEpochSec),
  };
  if (typeof info.retryAfterSec === "number") {
    headers["Retry-After"] = String(Math.max(1, Math.ceil(info.retryAfterSec)));
  }
  return headers;
}

export function isUpstreamRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const record = err as Record<string, unknown>;
  if (record.status === 429 || record.code === 429) return true;
  const msg =
    typeof record.message === "string"
      ? record.message
      : err instanceof Error
        ? err.message
        : "";
  return /429|RESOURCE_EXHAUSTED|Too Many Requests|quota exceeded/i.test(msg);
}

/**
 * Atomically checks and consumes per-shop AI quota across both minute (burst)
 * and daily (budget) fixed UTC windows inside a Firestore transaction.
 * Bucket documents include an `expireAt` Timestamp for Firestore TTL cleanup.
 */
export async function consumeAiRateLimit(
  shopId: string,
  opts: {
    now?: Date;
    cost?: number;
    perMinute?: number;
    perDay?: number;
    dbOverride?: Firestore;
  } = {}
): Promise<RateLimitResult> {
  const db = opts.dbOverride ?? getAdminDb();
  const defaults = getAiRateLimitConfig();
  const perMinute =
    typeof opts.perMinute === "number" && opts.perMinute >= 1
      ? Math.floor(opts.perMinute)
      : defaults.perMinute;
  const perDay =
    typeof opts.perDay === "number" && opts.perDay >= 1
      ? Math.floor(opts.perDay)
      : defaults.perDay;
  const cost = typeof opts.cost === "number" && opts.cost >= 1 ? Math.floor(opts.cost) : 1;

  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const iso = now.toISOString();

  const minuteKey = `min_${iso.slice(0, 16)}`; // YYYY-MM-DDTHH:mm
  const dayKey = `day_${iso.slice(0, 10)}`; // YYYY-MM-DD

  const minuteResetMs = (Math.floor(nowMs / 60_000) + 1) * 60_000;
  const dayResetMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);

  const bucketsCol = db.collection("shops").doc(shopId).collection("rate_limits");
  const minuteRef = bucketsCol.doc(minuteKey);
  const dayRef = bucketsCol.doc(dayKey);

  return db.runTransaction(async (tx) => {
    const [minuteSnap, daySnap] = await Promise.all([tx.get(minuteRef), tx.get(dayRef)]);

    const minuteCount = minuteSnap.exists ? Number(minuteSnap.data()?.count || 0) : 0;
    const dayCount = daySnap.exists ? Number(daySnap.data()?.count || 0) : 0;

    if (dayCount + cost > perDay) {
      const retryAfterSec = Math.max(1, Math.ceil((dayResetMs - nowMs) / 1000));
      throw new RateLimitError("Daily AI request limit reached for this shop.", {
        window: "day",
        limit: perDay,
        remaining: Math.max(0, perDay - dayCount),
        retryAfterSec,
        resetAt: new Date(dayResetMs).toISOString(),
      });
    }

    if (minuteCount + cost > perMinute) {
      const retryAfterSec = Math.max(1, Math.ceil((minuteResetMs - nowMs) / 1000));
      throw new RateLimitError("Per-minute AI request limit reached for this shop.", {
        window: "minute",
        limit: perMinute,
        remaining: Math.max(0, perMinute - minuteCount),
        retryAfterSec,
        resetAt: new Date(minuteResetMs).toISOString(),
      });
    }

    const nextMinuteCount = minuteCount + cost;
    const nextDayCount = dayCount + cost;

    tx.set(
      minuteRef,
      {
        window: "minute",
        count: nextMinuteCount,
        updatedAt: iso,
        expireAt: Timestamp.fromDate(new Date(minuteResetMs + 60_000)),
      },
      { merge: true }
    );

    tx.set(
      dayRef,
      {
        window: "day",
        count: nextDayCount,
        updatedAt: iso,
        expireAt: Timestamp.fromDate(new Date(dayResetMs + 24 * 60 * 60 * 1000)),
      },
      { merge: true }
    );

    const minuteRemaining = Math.max(0, perMinute - nextMinuteCount);
    const dayRemaining = Math.max(0, perDay - nextDayCount);
    const reportDay = dayRemaining < minuteRemaining;

    return {
      window: reportDay ? "day" : "minute",
      limit: reportDay ? perDay : perMinute,
      remaining: reportDay ? dayRemaining : minuteRemaining,
      resetAt: new Date(reportDay ? dayResetMs : minuteResetMs).toISOString(),
      minuteLimit: perMinute,
      minuteRemaining,
      dayLimit: perDay,
      dayRemaining,
    };
  });
}
