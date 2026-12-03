"use client";

import * as React from "react";
import { Download } from "lucide-react";
import { AdminShell } from "@/components/admin/admin-shell";
import { useAuth } from "@/components/providers/auth-provider";
import type { AdminAuditLog, AdminAuditResponse } from "@/lib/types";
import { formatDateTime } from "@/lib/utils";

export function AdminAuditView() {
  const { authedFetch, user } = useAuth();
  const [logs, setLogs] = React.useState<AdminAuditLog[]>([]);
  const [filter, setFilter] = React.useState<"all" | "error" | "admin_action">("all");
  const [loading, setLoading] = React.useState(true);
  const [forbidden, setForbidden] = React.useState(false);

  const loadLogs = React.useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const qs =
        filter === "error"
          ? "?status=error"
          : filter === "admin_action"
            ? "?kind=admin_action"
            : "";
      const res = await authedFetch(`/api/admin/audit${qs}`);
      if (res.status === 403) {
        setForbidden(true);
        return;
      }
      const json = (await res.json()) as AdminAuditResponse;
      if (res.ok) setLogs(json.logs || []);
    } finally {
      setLoading(false);
    }
  }, [authedFetch, filter, user]);

  React.useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const exportCsv = () => {
    const header = "timestamp,kind,shopId,source,tools,latencyMs,status,action,errorCode";
    const rows = logs.map((l) =>
      [
        l.createdAt,
        l.kind,
        l.shopId,
        l.source || "",
        (l.toolsCalled || []).join("|"),
        l.latencyMs ?? "",
        l.status,
        l.action || "",
        l.errorCode || "",
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(",")
    );
    const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `khata-admin-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AdminShell accessDenied={forbidden}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight">Operational Telemetry &amp; Audit Log</h2>
            <p className="text-xs text-muted-foreground">
              PII-free agent tool telemetry, errors, and immutable admin actions.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {(
              [
                { id: "all", label: "All" },
                { id: "error", label: "Errors" },
                { id: "admin_action", label: "Admin Actions" },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`h-8 rounded-full border px-3 text-xs font-semibold transition ${
                  filter === f.id
                    ? "border-emerald-500 bg-emerald-500 text-emerald-950"
                    : "border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                {f.label}
              </button>
            ))}

            <button
              type="button"
              onClick={exportCsv}
              disabled={logs.length === 0}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-semibold hover:border-emerald-500/50 disabled:opacity-50"
            >
              <Download className="size-3.5" />
              <span>CSV</span>
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {loading ? (
            <div className="rounded-2xl border border-border bg-card p-6 text-center text-xs text-muted-foreground">
              Loading audit logs...
            </div>
          ) : logs.length === 0 ? (
            <div className="rounded-2xl border border-border bg-card p-6 text-center text-xs text-muted-foreground">
              No matching events yet.
            </div>
          ) : (
            logs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-card px-4 py-3 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      log.status === "error"
                        ? "bg-rose-500/15 text-rose-400"
                        : "bg-emerald-500/15 text-emerald-400"
                    }`}
                  >
                    {log.status}
                  </span>
                  <span className="font-semibold text-foreground">
                    {log.action || log.kind}
                  </span>
                  {log.source && (
                    <span className="rounded-full border border-border bg-secondary px-2 py-0.5 text-[10px] text-muted-foreground">
                      {log.source}
                    </span>
                  )}
                  {log.toolsCalled && log.toolsCalled.length > 0 && (
                    <span className="font-mono text-[11px] text-emerald-400">
                      {log.toolsCalled.join(", ")}
                    </span>
                  )}
                  {log.errorCode && (
                    <span className="font-mono text-[11px] text-rose-400">{log.errorCode}</span>
                  )}
                </div>

                <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                  {typeof log.latencyMs === "number" && (
                    <span className="ltr-nums">{log.latencyMs}ms</span>
                  )}
                  <span className="font-mono">{log.shopId.slice(0, 10)}</span>
                  <span>{formatDateTime(log.createdAt, "roman")}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </AdminShell>
  );
}
