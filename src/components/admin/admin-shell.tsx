"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  ArrowLeft,
  BarChart3,
  ExternalLink,
  ShieldAlert,
  Store,
} from "lucide-react";
import { useAuth } from "@/components/providers/auth-provider";
import { BrandMark } from "@/components/ui/brand-mark";

const SignInScreen = dynamic(
  () => import("@/components/khata/sign-in-screen").then((m) => m.SignInScreen),
  {
    loading: () => (
      <div className="flex min-h-dvh items-center justify-center bg-background">
        <div className="size-10 animate-pulse rounded-full bg-emerald-500/40" />
      </div>
    ),
  }
);

interface AdminShellProps {
  children: React.ReactNode;
  accessDenied?: boolean;
  projectId?: string;
}

const NAV_ITEMS = [
  { href: "/admin", label: "Overview", icon: BarChart3 },
  { href: "/admin/shops", label: "Shops", icon: Store },
  { href: "/admin/audit", label: "Audit & Errors", icon: Activity },
];

export function AdminShell({
  children,
  accessDenied = false,
  projectId = "khata-agent-516521",
}: AdminShellProps) {
  const pathname = usePathname();
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background">
        <div className="size-10 animate-pulse rounded-full bg-emerald-500/40" />
      </div>
    );
  }

  if (!user) {
    return <SignInScreen />;
  }

  return (
    <div className="min-h-dvh bg-background text-foreground" dir="ltr">
      {/* Top Admin Header */}
      <header className="sticky top-0 z-30 border-b border-border bg-card/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-xl bg-emerald-500/15 text-primary">
              <BrandMark size={22} />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold tracking-tight">Khata Agent Admin</h1>
                <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
                  Control Plane
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">{user.email || user.uid}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={`https://console.cloud.google.com/billing?project=${projectId}`}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden items-center gap-1 rounded-full border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-muted-foreground transition hover:border-emerald-500/45 hover:text-foreground sm:inline-flex"
            >
              <span>GCP Billing</span>
              <ExternalLink className="size-3" />
            </a>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary px-3 py-1.5 text-xs font-semibold text-foreground transition hover:border-emerald-500/50"
            >
              <ArrowLeft className="size-3.5" />
              <span>Shop App</span>
            </Link>
          </div>
        </div>

        {/* Sub-nav tabs */}
        <nav className="mx-auto flex max-w-5xl items-center gap-1 px-4 pb-2.5">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                  active
                    ? "border-emerald-500 bg-emerald-500 text-emerald-950"
                    : "border-border bg-secondary/60 text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="size-3.5" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6">
        {accessDenied ? (
          <div className="mx-auto max-w-md space-y-3 rounded-3xl border border-rose-500/35 bg-card p-6 text-center">
            <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-rose-500/15 text-rose-400">
              <ShieldAlert className="size-6" />
            </span>
            <h2 className="text-base font-bold">Admin Access Restricted (403)</h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              This area requires both a Firebase <code className="text-foreground">admin: true</code>{" "}
              custom claim (granted via <code className="text-foreground">scripts/grant-admin.ts</code>)
              and server allowlist membership.
            </p>
            <Link
              href="/"
              className="inline-flex h-10 items-center justify-center rounded-xl bg-emerald-500 px-5 text-xs font-bold text-emerald-950"
            >
              Return to Khata App
            </Link>
          </div>
        ) : (
          children
        )}
      </main>
    </div>
  );
}
