"use client";

import * as React from "react";
import { CustomerDetailView } from "@/components/khata/customer-detail-view";
import { SignInScreen } from "@/components/khata/sign-in-screen";
import { useAuth } from "@/components/providers/auth-provider";

export default function CustomerDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = React.use(params);
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background">
        <div className="size-12 animate-pulse rounded-full bg-emerald-500/40" />
      </div>
    );
  }

  return user ? <CustomerDetailView customerId={id} /> : <SignInScreen />;
}
