"use client";

import * as React from "react";
import {
  Activity,
  Camera,
  Clock,
  ExternalLink,
  Keyboard,
  Mic,
  RefreshCw,
  RotateCcw,
  Store,
} from "lucide-react";
import { AdminShell } from "@/components/admin/admin-shell";
import { useAuth } from "@/components/providers/auth-provider";
import type { AdminOverviewResponse } from "@/lib/types";
import { formatPKR } from "@/lib/utils";

export function AdminOverviewView() {
  const { authedFetch, user } = useAuth();
  const [data, setData] = React.useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [forbidden, setForbidden] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const res = await authedFetch("/api/admin/overview?days=14");
      if (res.status === 403) {
        setForbidden(true);
        return;
      }
      const json = (await res.json()) as AdminOverviewResponse & { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load admin overview.");
      setForbidden(false);
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load metrics.");
    } finally {
      setLoading(false);
    }
  }, [authedFetch, user]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const maxDailyReqs = Math.max(1, ...(data?.daily.map((d) => d.agentRequestsTotal) ?? [1]));
  const totalChannels = Math.max(
    1,
    (data?.totals.voiceRequests ?? 0) +
      (data?.totals.textRequests ?? 0) +
      (data?.totals.photoImports ?? 0)
  );

  return (
    <AdminShell accessDenied={forbidden} projectId={data?.projectId}>
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight">Operations &amp; Analytics (14d)</h2>
            <p className="text-xs text-muted-foreground">
              Pre-aggregated from Firestore daily rollups (≤ 15 doc reads/load)
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold hover:border-emerald-500/50 disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>

        {error && (
          <div className="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        {loading && !data ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-28 animate-pulse rounded-2xl border border-border bg-card" />
            ))}
          </div>
        ) : data ? (
          <>
            {/* KPI Bento Grid */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="bento-hero rounded-2xl border border-border p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Total Shops</span>
                  <Store className="size-4 text-emerald-400" />
                </div>
                <p className="ltr-nums mt-2 text-2xl font-extrabold">{data.totalShops}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {data.activeShopsLast7d} active (7d) · {data.suspendedShops} suspended
                </p>
              </div>

              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Agent Success</span>
                  <Activity className="size-4 text-emerald-400" />
                </div>
                <p className="ltr-nums mt-2 text-2xl font-extrabold text-[var(--wapas)]">
                  {data.totals.successRatePct}%
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {data.totals.agentRequestsTotal} calls · {data.totals.agentRequestsFailed} errors
                </p>
              </div>

              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Ledger Volume</span>
                  <RotateCcw className="size-4 text-rose-400" />
                </div>
                <p className="ltr-nums mt-2 text-xl font-extrabold">
                  {formatPKR(data.totals.creditsRecordedPKR + data.totals.paymentsRecordedPKR)}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Undo: {data.totals.undoCount} · Reminders: {data.totals.remindersDraftedCount}
                </p>
              </div>

              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Avg AI Latency</span>
                  <Clock className="size-4 text-sky-400" />
                </div>
                <p className="ltr-nums mt-2 text-2xl font-extrabold">{data.totals.avgLatencyMs}ms</p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {(data.totals.totalTokens ?? 0) > 0
                    ? `${(data.totals.totalTokens ?? 0).toLocaleString("en-PK")} tokens`
                    : "Vertex AI Gemini Flash"}
                  {(data.totals.rateLimitedRequests ?? 0) > 0
                    ? ` · ${data.totals.rateLimitedRequests} throttled`
                    : ""}
                </p>
              </div>
            </div>

            {/* 14-day Trend + Channel Split */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="rounded-3xl border border-border bg-card p-4 lg:col-span-7">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Daily Agent Activity (14 Days)
                </h3>
                <div className="mt-4 flex h-36 items-end gap-1.5">
                  {data.daily.map((day) => {
                    const heightPct = Math.max(
                      6,
                      Math.round((day.agentRequestsTotal / maxDailyReqs) * 100)
                    );
                    return (
                      <div key={day.date} className="group flex flex-1 flex-col items-center gap-1">
                        <div className="relative flex h-28 w-full items-end">
                          <div
                            title={`${day.date}: ${day.agentRequestsTotal} calls`}
                            className="w-full rounded-t-md bg-emerald-500/75 transition group-hover:bg-emerald-400"
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                        <span className="text-[9px] text-muted-foreground">
                          {day.date.slice(8)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-4 rounded-3xl border border-border bg-card p-4 lg:col-span-5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Input Channel Breakdown
                </h3>
                <div className="space-y-3">
                  {[
                    { label: "Voice (Audio)", count: data.totals.voiceRequests, icon: Mic, color: "bg-emerald-500" },
                    { label: "Keyboard (Text)", count: data.totals.textRequests, icon: Keyboard, color: "bg-sky-400" },
                    { label: "Register Photo", count: data.totals.photoImports, icon: Camera, color: "bg-amber-400" },
                  ].map(({ label, count, icon: Icon, color }) => {
                    const pct = Math.round((count / totalChannels) * 100);
                    return (
                      <div key={label} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            <Icon className="size-3.5 text-muted-foreground" />
                            {label}
                          </span>
                          <span className="ltr-nums text-muted-foreground">
                            {count} ({pct}%)
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                          <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Native GCP Observability Deep Links */}
                <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                  {[
                    {
                      label: "Cloud Logging",
                      href: `https://console.cloud.google.com/logs/query?project=${data.projectId}`,
                    },
                    {
                      label: "Vertex AI Metrics",
                      href: `https://console.cloud.google.com/vertex-ai?project=${data.projectId}`,
                    },
                    {
                      label: "Firebase Console",
                      href: `https://console.firebase.google.com/project/${data.projectId}`,
                    },
                  ].map((link) => (
                    <a
                      key={link.label}
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary px-2.5 py-1 text-[11px] font-medium text-muted-foreground hover:border-emerald-500/45 hover:text-foreground"
                    >
                      <span>{link.label}</span>
                      <ExternalLink className="size-3" />
                    </a>
                  ))}
                </div>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </AdminShell>
  );
}
