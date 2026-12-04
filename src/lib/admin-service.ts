import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import { invalidateShopStatusCache } from "./auth-server";
import { getAdminDb } from "./firebase-admin";
import type {
  AdminAuditLog,
  AdminAuditResponse,
  AdminDailyMetric,
  AdminOverviewResponse,
  AdminShopSummary,
  AdminShopsResponse,
  AiTokenUsage,
  ExecutedAction,
  ShopStatus,
  TransactionSource,
} from "./types";

export const DAILY_METRIC_SHARD_COUNT = 20;

const ADMIN_OVERVIEW_CACHE_TTL_MS = 15_000;
const adminOverviewCache = new Map<number, { data: AdminOverviewResponse; expiresAt: number }>();

export function clearAdminOverviewCache(): void {
  adminOverviewCache.clear();
}

function getDb(db?: Firestore): Firestore {
  return db ?? getAdminDb();
}

export function todayDateKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function emptyDailyMetric(date: string): AdminDailyMetric {
  return {
    date,
    agentRequestsTotal: 0,
    agentRequestsFailed: 0,
    rateLimitedRequests: 0,
    voiceRequests: 0,
    textRequests: 0,
    photoImports: 0,
    creditsRecordedCount: 0,
    creditsRecordedPKR: 0,
    paymentsRecordedCount: 0,
    paymentsRecordedPKR: 0,
    undoCount: 0,
    remindersDraftedCount: 0,
    totalLatencyMs: 0,
    totalTokens: 0,
  };
}

function addMetricDoc(target: AdminDailyMetric, d: Record<string, unknown>): void {
  target.agentRequestsTotal += Number(d.agentRequestsTotal || 0);
  target.agentRequestsFailed += Number(d.agentRequestsFailed || 0);
  target.rateLimitedRequests += Number(d.rateLimitedRequests || 0);
  target.voiceRequests += Number(d.voiceRequests || 0);
  target.textRequests += Number(d.textRequests || 0);
  target.photoImports += Number(d.photoImports || 0);
  target.creditsRecordedCount += Number(d.creditsRecordedCount || 0);
  target.creditsRecordedPKR += Number(d.creditsRecordedPKR || 0);
  target.paymentsRecordedCount += Number(d.paymentsRecordedCount || 0);
  target.paymentsRecordedPKR += Number(d.paymentsRecordedPKR || 0);
  target.undoCount += Number(d.undoCount || 0);
  target.remindersDraftedCount += Number(d.remindersDraftedCount || 0);
  target.totalLatencyMs += Number(d.totalLatencyMs || 0);
  target.totalTokens += Number(d.totalTokens || 0);
}

function getRetentionDays(): number {
  const raw = Number(process.env.AUDIT_RETENTION_DAYS || 90);
  return Number.isFinite(raw) && raw >= 1 ? Math.round(raw) : 90;
}

function toIso(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null && "toDate" in value) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

export interface AgentTelemetryInput {
  shopId: string;
  kind: "agent_call" | "photo_import";
  source: TransactionSource;
  latencyMs: number;
  status: "ok" | "error";
  actions?: ExecutedAction[];
  importedCount?: number;
  importedCreditPKR?: number;
  importedPaymentPKR?: number;
  errorCode?: string;
  usage?: AiTokenUsage;
}

/**
 * Non-fatal operational telemetry writer: updates atomic daily rollup counters
 * and appends a PII-free audit log entry with Firestore TTL expiration.
 */
export async function recordAgentTelemetry(
  input: AgentTelemetryInput,
  dbOverride?: Firestore
): Promise<void> {
  try {
    const db = getDb(dbOverride);
    const now = new Date();
    const dateKey = todayDateKey(now);
    const expireAt = Timestamp.fromDate(
      new Date(now.getTime() + getRetentionDays() * 24 * 60 * 60 * 1000)
    );

    const actions = input.actions ?? [];
    let creditsCount = 0;
    let creditsPKR = input.importedCreditPKR ?? 0;
    let paymentsCount = 0;
    let paymentsPKR = input.importedPaymentPKR ?? 0;
    let undoCount = 0;
    let remindersCount = 0;

    for (const a of actions) {
      if (a.tool === "add_credit") {
        creditsCount++;
        creditsPKR += a.amount ?? 0;
      } else if (a.tool === "record_payment") {
        paymentsCount++;
        paymentsPKR += a.amount ?? 0;
      } else if (a.tool === "undo_last") {
        undoCount++;
      } else if (a.tool === "draft_reminder") {
        remindersCount++;
      }
    }

    const shardId = String(Math.floor(Math.random() * DAILY_METRIC_SHARD_COUNT));
    const dailyShardRef = db
      .collection("admin_metrics")
      .doc("daily")
      .collection("days")
      .doc(dateKey)
      .collection("shards")
      .doc(shardId);
    const auditRef = db.collection("admin_audit_logs").doc();
    const shopRef = db.collection("shops").doc(input.shopId);

    const isRateLimited =
      input.errorCode === "RATE_LIMITED" || input.errorCode === "UPSTREAM_RATE_LIMITED";
    const totalTokens = Math.max(0, Math.round(input.usage?.totalTokens ?? 0));

    const batch = db.batch();
    batch.set(
      dailyShardRef,
      {
        date: dateKey,
        agentRequestsTotal: FieldValue.increment(1),
        agentRequestsFailed: FieldValue.increment(input.status === "error" ? 1 : 0),
        rateLimitedRequests: FieldValue.increment(isRateLimited ? 1 : 0),
        voiceRequests: FieldValue.increment(input.source === "voice" ? 1 : 0),
        textRequests: FieldValue.increment(input.source === "text" ? 1 : 0),
        photoImports: FieldValue.increment(input.kind === "photo_import" ? 1 : 0),
        creditsRecordedCount: FieldValue.increment(creditsCount),
        creditsRecordedPKR: FieldValue.increment(creditsPKR),
        paymentsRecordedCount: FieldValue.increment(paymentsCount),
        paymentsRecordedPKR: FieldValue.increment(paymentsPKR),
        undoCount: FieldValue.increment(undoCount),
        remindersDraftedCount: FieldValue.increment(remindersCount),
        totalLatencyMs: FieldValue.increment(Math.max(0, Math.round(input.latencyMs))),
        totalTokens: FieldValue.increment(totalTokens),
      },
      { merge: true }
    );

    batch.set(auditRef, {
      kind: input.kind,
      shopId: input.shopId,
      actorUid: input.shopId,
      source: input.source,
      toolsCalled: actions.map((a) => a.tool),
      latencyMs: Math.max(0, Math.round(input.latencyMs)),
      ...(input.usage
        ? {
            totalTokens,
            modelCalls: Math.max(0, Math.round(input.usage.modelCalls)),
          }
        : {}),
      status: input.status,
      ...(input.errorCode ? { errorCode: input.errorCode.slice(0, 80) } : {}),
      createdAt: now.toISOString(),
      expireAt,
    });

    const txDelta = creditsCount + paymentsCount + (input.importedCount ?? 0);
    batch.set(
      shopRef,
      {
        lastActiveAt: now.toISOString(),
        ...(txDelta > 0 ? { txCount: FieldValue.increment(txDelta) } : {}),
      },
      { merge: true }
    );

    await batch.commit();
  } catch (err) {
    console.warn("[admin-telemetry] Non-fatal write failure:", err);
  }
}

export async function recordAdminAction(
  params: {
    actorUid: string;
    targetShopId: string;
    action: string;
    status?: "ok" | "error";
    errorCode?: string;
  },
  dbOverride?: Firestore
): Promise<void> {
  const db = getDb(dbOverride);
  const now = new Date();
  const expireAt = Timestamp.fromDate(
    new Date(now.getTime() + getRetentionDays() * 24 * 60 * 60 * 1000)
  );
  await db.collection("admin_audit_logs").doc().set({
    kind: "admin_action",
    shopId: params.targetShopId,
    actorUid: params.actorUid,
    action: params.action,
    status: params.status ?? "ok",
    ...(params.errorCode ? { errorCode: params.errorCode } : {}),
    createdAt: now.toISOString(),
    expireAt,
  });
}

export async function getAdminOverview(
  days = 14,
  dbOverride?: Firestore
): Promise<AdminOverviewResponse> {
  const db = getDb(dbOverride);
  const clampedDays = Math.min(30, Math.max(1, Math.round(days)));

  const nowMs = Date.now();
  const cached = adminOverviewCache.get(clampedDays);
  if (cached && cached.expiresAt > nowMs) {
    return cached.data;
  }

  const dateKeys: string[] = [];
  const now = new Date(nowMs);
  for (let i = clampedDays - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    dateKeys.push(todayDateKey(d));
  }

  const daysCol = db.collection("admin_metrics").doc("daily").collection("days");
  const shopsCol = db.collection("shops");
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const supportsCount =
    typeof (shopsCol as unknown as { count?: unknown }).count === "function";

  const shopStatsPromise: Promise<{
    totalShops: number;
    activeShopsLast7d: number;
    suspendedShops: number;
  }> = supportsCount
    ? Promise.all([
        shopsCol.count().get(),
        shopsCol.where("status", "==", "suspended").count().get(),
        shopsCol.where("lastActiveAt", ">=", sevenDaysAgo).count().get(),
      ]).then(([totalSnap, suspendedSnap, activeSnap]) => ({
        totalShops: totalSnap.data().count,
        suspendedShops: suspendedSnap.data().count,
        activeShopsLast7d: activeSnap.data().count,
      }))
    : shopsCol.get().then((shopsSnap) => {
        let activeShopsLast7d = 0;
        let suspendedShops = 0;
        for (const doc of shopsSnap.docs) {
          const d = doc.data();
          if (d.status === "suspended") suspendedShops++;
          const lastActive = toIso(d.lastActiveAt || d.createdAt);
          if (lastActive >= sevenDaysAgo) activeShopsLast7d++;
        }
        return {
          totalShops: shopsSnap.size,
          activeShopsLast7d,
          suspendedShops,
        };
      });

  const [legacyDaysSnap, shardSnaps, shopStats] = await Promise.all([
    daysCol.where("date", ">=", dateKeys[0]).get(),
    Promise.all(dateKeys.map((date) => daysCol.doc(date).collection("shards").get())),
    shopStatsPromise,
  ]);

  const byDate = new Map<string, AdminDailyMetric>(
    dateKeys.map((date) => [date, emptyDailyMetric(date)])
  );

  for (const doc of legacyDaysSnap.docs) {
    const d = doc.data();
    const key = String(d.date || doc.id);
    const bucket = byDate.get(key);
    if (bucket) addMetricDoc(bucket, d);
  }

  for (let i = 0; i < dateKeys.length; i++) {
    const bucket = byDate.get(dateKeys[i])!;
    for (const doc of shardSnaps[i].docs) {
      addMetricDoc(bucket, doc.data());
    }
  }

  const daily: AdminDailyMetric[] = dateKeys.map((date) => byDate.get(date)!);

  const totalsAcc = daily.reduce(
    (acc, m) => ({
      agentRequestsTotal: acc.agentRequestsTotal + m.agentRequestsTotal,
      agentRequestsFailed: acc.agentRequestsFailed + m.agentRequestsFailed,
      rateLimitedRequests: acc.rateLimitedRequests + m.rateLimitedRequests,
      voiceRequests: acc.voiceRequests + m.voiceRequests,
      textRequests: acc.textRequests + m.textRequests,
      photoImports: acc.photoImports + m.photoImports,
      creditsRecordedPKR: acc.creditsRecordedPKR + m.creditsRecordedPKR,
      paymentsRecordedPKR: acc.paymentsRecordedPKR + m.paymentsRecordedPKR,
      undoCount: acc.undoCount + m.undoCount,
      remindersDraftedCount: acc.remindersDraftedCount + m.remindersDraftedCount,
      totalLatencyMs: acc.totalLatencyMs + m.totalLatencyMs,
      totalTokens: acc.totalTokens + m.totalTokens,
    }),
    {
      agentRequestsTotal: 0,
      agentRequestsFailed: 0,
      rateLimitedRequests: 0,
      voiceRequests: 0,
      textRequests: 0,
      photoImports: 0,
      creditsRecordedPKR: 0,
      paymentsRecordedPKR: 0,
      undoCount: 0,
      remindersDraftedCount: 0,
      totalLatencyMs: 0,
      totalTokens: 0,
    }
  );

  const successRatePct =
    totalsAcc.agentRequestsTotal > 0
      ? Math.round(
          ((totalsAcc.agentRequestsTotal - totalsAcc.agentRequestsFailed) /
            totalsAcc.agentRequestsTotal) *
            1000
        ) / 10
      : 100;

  const avgLatencyMs =
    totalsAcc.agentRequestsTotal > 0
      ? Math.round(totalsAcc.totalLatencyMs / totalsAcc.agentRequestsTotal)
      : 0;

  const result: AdminOverviewResponse = {
    totalShops: shopStats.totalShops,
    activeShopsLast7d: shopStats.activeShopsLast7d,
    suspendedShops: shopStats.suspendedShops,
    totals: {
      agentRequestsTotal: totalsAcc.agentRequestsTotal,
      agentRequestsFailed: totalsAcc.agentRequestsFailed,
      rateLimitedRequests: totalsAcc.rateLimitedRequests,
      successRatePct,
      avgLatencyMs,
      totalTokens: totalsAcc.totalTokens,
      voiceRequests: totalsAcc.voiceRequests,
      textRequests: totalsAcc.textRequests,
      photoImports: totalsAcc.photoImports,
      creditsRecordedPKR: totalsAcc.creditsRecordedPKR,
      paymentsRecordedPKR: totalsAcc.paymentsRecordedPKR,
      undoCount: totalsAcc.undoCount,
      remindersDraftedCount: totalsAcc.remindersDraftedCount,
    },
    daily,
    projectId:
      process.env.GOOGLE_CLOUD_PROJECT ||
      process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
      "khata-agent-516521",
  };

  adminOverviewCache.set(clampedDays, {
    data: result,
    expiresAt: nowMs + ADMIN_OVERVIEW_CACHE_TTL_MS,
  });

  return result;
}

export async function listAdminShops(
  opts: { search?: string; limit?: number } = {},
  dbOverride?: Firestore
): Promise<AdminShopsResponse> {
  const db = getDb(dbOverride);
  const limit = Math.min(100, Math.max(1, opts.limit ?? 50));
  const snap = await db.collection("shops").limit(limit).get();

  let shops: AdminShopSummary[] = snap.docs.map((doc) => {
    const d = doc.data();
    return {
      shopId: doc.id,
      name: String(d.name || "Bismillah Kiryana"),
      ownerName: String(d.ownerName || "Dukaandar"),
      language: d.language === "urdu" ? "urdu" : "roman",
      status: d.status === "suspended" ? "suspended" : "active",
      customerCount: Number(d.customerCount || 0),
      txCount: Number(d.txCount || 0),
      lastActiveAt: toIso(d.lastActiveAt || d.createdAt),
      createdAt: toIso(d.createdAt),
    };
  });

  if (opts.search?.trim()) {
    const q = opts.search.trim().toLowerCase();
    shops = shops.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.ownerName.toLowerCase().includes(q) ||
        s.shopId.toLowerCase().includes(q)
    );
  }

  shops.sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
  return { shops, total: shops.length };
}

export async function updateShopStatus(
  params: { shopId: string; status: ShopStatus; actorUid: string },
  dbOverride?: Firestore
): Promise<AdminShopSummary> {
  const db = getDb(dbOverride);
  const ref = db.collection("shops").doc(params.shopId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new Error("Shop not found.");
  }

  await ref.update({
    status: params.status,
    updatedAt: new Date().toISOString(),
  });

  invalidateShopStatusCache(params.shopId);
  clearAdminOverviewCache();

  await recordAdminAction(
    {
      actorUid: params.actorUid,
      targetShopId: params.shopId,
      action: params.status === "suspended" ? "suspend_shop" : "activate_shop",
    },
    db
  );

  const d = snap.data()!;
  return {
    shopId: snap.id,
    name: String(d.name || "Bismillah Kiryana"),
    ownerName: String(d.ownerName || "Dukaandar"),
    language: d.language === "urdu" ? "urdu" : "roman",
    status: params.status,
    customerCount: Number(d.customerCount || 0),
    txCount: Number(d.txCount || 0),
    lastActiveAt: toIso(d.lastActiveAt || d.createdAt),
    createdAt: toIso(d.createdAt),
  };
}

export async function listAdminAuditLogs(
  opts: { limit?: number; status?: "ok" | "error"; kind?: AdminAuditLog["kind"] } = {},
  dbOverride?: Firestore
): Promise<AdminAuditResponse> {
  const db = getDb(dbOverride);
  const limit = Math.min(200, Math.max(1, opts.limit ?? 50));

  const snap = await db
    .collection("admin_audit_logs")
    .orderBy("createdAt", "desc")
    .limit(limit)
    .get();

  let logs: AdminAuditLog[] = snap.docs.map((doc) => {
    const d = doc.data();
    return {
      id: doc.id,
      kind:
        d.kind === "photo_import" || d.kind === "admin_action" ? d.kind : "agent_call",
      shopId: String(d.shopId || ""),
      actorUid: String(d.actorUid || ""),
      source:
        d.source === "voice" || d.source === "photo" || d.source === "text"
          ? d.source
          : undefined,
      toolsCalled: Array.isArray(d.toolsCalled) ? d.toolsCalled.map(String) : undefined,
      latencyMs: typeof d.latencyMs === "number" ? d.latencyMs : undefined,
      totalTokens: typeof d.totalTokens === "number" ? d.totalTokens : undefined,
      modelCalls: typeof d.modelCalls === "number" ? d.modelCalls : undefined,
      status: d.status === "error" ? "error" : "ok",
      errorCode: typeof d.errorCode === "string" ? d.errorCode : undefined,
      action: typeof d.action === "string" ? d.action : undefined,
      createdAt: toIso(d.createdAt),
    };
  });

  if (opts.status) logs = logs.filter((l) => l.status === opts.status);
  if (opts.kind) logs = logs.filter((l) => l.kind === opts.kind);

  return { logs };
}
