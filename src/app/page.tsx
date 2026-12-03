"use client";

import Link from "next/link";
import { HomeDashboard } from "@/components/khata/home-dashboard";
import { SignInScreen } from "@/components/khata/sign-in-screen";
import { useAuth } from "@/components/providers/auth-provider";

export default function HomePage() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-between bg-background px-5 py-6">
        <div />
        <div className="flex flex-col items-center gap-3">
          <div className="size-14 animate-pulse rounded-full bg-gradient-to-br from-emerald-300 via-emerald-500 to-teal-600 shadow-[0_0_32px_rgba(16,185,129,0.5)]" />
          <p className="text-xs font-medium text-muted-foreground">Munshi load ho raha hai...</p>
        </div>
        <footer className="text-center text-[11px] text-muted-foreground">
          <Link
            href="/privacy"
            className="underline decoration-muted-foreground/50 underline-offset-4 transition hover:text-foreground"
          >
            Privacy Policy
          </Link>
        </footer>
      </div>
    );
  }

  return user ? <HomeDashboard /> : <SignInScreen />;
}
