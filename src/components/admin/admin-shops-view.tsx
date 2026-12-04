"use client";

import * as React from "react";
import { Ban, CheckCircle2, Search } from "lucide-react";
import { AdminShell } from "@/components/admin/admin-shell";
import { useAuth } from "@/components/providers/auth-provider";
import type { AdminShopSummary, AdminShopsResponse, ShopStatus } from "@/lib/types";
import { formatRelativeTime } from "@/lib/utils";

export function AdminShopsView() {
  const { authedFetch, user } = useAuth();
  const [shops, setShops] = React.useState<AdminShopSummary[]>([]);
  const [search, setSearch] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [forbidden, setForbidden] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === debouncedSearch) return;
    const timer = setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, debouncedSearch]);

  React.useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    let active = true;

    const loadShops = async () => {
      setLoading(true);
      setError(null);
      try {
        const qs = debouncedSearch ? `?search=${encodeURIComponent(debouncedSearch)}` : "";
        const res = await authedFetch(`/api/admin/shops${qs}`, { signal: controller.signal });
        if (!active || controller.signal.aborted) return;
        if (res.status === 403) {
          setForbidden(true);
          return;
        }
        const json = (await res.json()) as AdminShopsResponse & { error?: string };
        if (!active || controller.signal.aborted) return;
        if (!res.ok) throw new Error(json.error || "Failed to load shops.");
        setShops(json.shops);
      } catch (err) {
        if (
          !active ||
          controller.signal.aborted ||
          (err instanceof Error && err.name === "AbortError")
        ) {
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load shops.");
      } finally {
        if (active && !controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    void loadShops();
    return () => {
      active = false;
      controller.abort();
    };
  }, [authedFetch, debouncedSearch, user]);

  const toggleStatus = async (shop: AdminShopSummary) => {
    const nextStatus: ShopStatus = shop.status === "suspended" ? "active" : "suspended";
    setBusyId(shop.shopId);
    setError(null);
    try {
      const res = await authedFetch(`/api/admin/shops/${shop.shopId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = (await res.json()) as { shop?: AdminShopSummary; error?: string };
      if (!res.ok) throw new Error(json.error || "Update failed.");
      if (json.shop) {
        setShops((prev) => prev.map((s) => (s.shopId === shop.shopId ? json.shop! : s)));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update shop status.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AdminShell accessDenied={forbidden}>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-bold tracking-tight">Shop Directory ({shops.length})</h2>
            <p className="text-xs text-muted-foreground">
              Manage tenant status without inspecting private customer phone records.
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search shop, owner, or UID..."
              className="h-10 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-emerald-500/60 focus:outline-none"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-secondary/60 text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-semibold">Shop</th>
                <th className="px-4 py-3 font-semibold">Owner</th>
                <th className="px-4 py-3 font-semibold">Customers / Tx</th>
                <th className="px-4 py-3 font-semibold">Last Active</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                    Loading shops...
                  </td>
                </tr>
              ) : shops.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                    No shops found.
                  </td>
                </tr>
              ) : (
                shops.map((s) => (
                  <tr key={s.shopId} className="hover:bg-secondary/30">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-foreground">{s.name}</div>
                      <div className="font-mono text-[10px] text-muted-foreground">
                        {s.shopId.slice(0, 16)}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{s.ownerName}</td>
                    <td className="ltr-nums px-4 py-3">
                      {s.customerCount} / {s.txCount}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {formatRelativeTime(s.lastActiveAt, "roman")}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          s.status === "suspended"
                            ? "bg-rose-500/15 text-rose-400"
                            : "bg-emerald-500/15 text-emerald-400"
                        }`}
                      >
                        {s.status === "suspended" ? "Suspended" : "Active"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={busyId === s.shopId}
                        onClick={() => void toggleStatus(s)}
                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition disabled:opacity-50 ${
                          s.status === "suspended"
                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25"
                            : "border-rose-500/40 bg-rose-500/15 text-rose-400 hover:bg-rose-500/25"
                        }`}
                      >
                        {s.status === "suspended" ? (
                          <>
                            <CheckCircle2 className="size-3.5" />
                            <span>Activate</span>
                          </>
                        ) : (
                          <>
                            <Ban className="size-3.5" />
                            <span>Suspend</span>
                          </>
                        )}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AdminShell>
  );
}
