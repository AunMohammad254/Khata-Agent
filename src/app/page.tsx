"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useAuth } from "@/components/providers/auth-provider";

function HomeShellSkeleton() {
  return (
    <div className="flex min-h-dvh flex-col justify-between bg-background px-4 py-4">
      <div className="mx-auto w-full max-w-md space-y-4">
        <div className="mx-auto h-10 w-64 animate-pulse rounded-full border border-border bg-card" />
        <div className="flex items-center justify-between">
          <div className="h-6 w-36 animate-pulse rounded-lg bg-card" />
          <div className="h-8 w-28 animate-pulse rounded-full bg-card" />
        </div>
        <div className="grid grid-cols-12 gap-2.5">
          <div className="col-span-7 h-32 animate-pulse rounded-3xl border border-border bg-card" />
          <div className="col-span-5 h-32 animate-pulse rounded-3xl border border-border bg-card" />
        </div>
        <div className="space-y-2.5">
          <div className="h-[74px] animate-pulse rounded-2xl border border-border bg-card/70" />
          <div className="h-[74px] animate-pulse rounded-2xl border border-border bg-card/70" />
          <div className="h-[74px] animate-pulse rounded-2xl border border-border bg-card/70" />
        </div>
      </div>

      <footer className="py-4 text-center text-[11px] text-muted-foreground">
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

const HomeDashboard = dynamic(
  () => import("@/components/khata/home-dashboard").then((m) => m.HomeDashboard),
  { loading: () => <HomeShellSkeleton /> }
);

const SignInScreen = dynamic(
  () => import("@/components/khata/sign-in-screen").then((m) => m.SignInScreen),
  { loading: () => <HomeShellSkeleton /> }
);

export default function HomePage() {
  const { user, loading } = useAuth();

  if (loading) {
    return <HomeShellSkeleton />;
  }

  return user ? <HomeDashboard /> : <SignInScreen />;
}
