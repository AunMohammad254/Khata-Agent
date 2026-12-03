"use client";

import { HomeDashboard } from "@/components/khata/home-dashboard";
import { SignInScreen } from "@/components/khata/sign-in-screen";
import { useAuth } from "@/components/providers/auth-provider";

export default function HomePage() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="size-14 animate-pulse rounded-full bg-gradient-to-br from-emerald-300 via-emerald-500 to-teal-600 shadow-[0_0_32px_rgba(16,185,129,0.5)]" />
          <p className="text-xs font-medium text-muted-foreground">Munshi load ho raha hai...</p>
        </div>
      </div>
    );
  }

  return user ? <HomeDashboard /> : <SignInScreen />;
}
