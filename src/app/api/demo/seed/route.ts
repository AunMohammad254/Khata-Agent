import { NextResponse } from "next/server";
import { AuthError, ForbiddenError, requireShopAuth } from "@/lib/auth-server";
import { listCustomersWithSummary, seedDemoDukaan } from "@/lib/ledger-service";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const auth = await requireShopAuth(request);
    const seeded = await seedDemoDukaan(auth.shopId, auth.ownerName);
    const summary = await listCustomersWithSummary(auth.shopId, auth.ownerName);
    return NextResponse.json({ ...seeded, ...summary });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("[/api/demo/seed] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to seed demo shop" },
      { status: 500 }
    );
  }
}
