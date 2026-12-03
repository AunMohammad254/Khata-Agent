import { NextResponse } from "next/server";
import { AuthError, ForbiddenError, requireShopAuth } from "@/lib/auth-server";
import { listCustomersWithSummary } from "@/lib/ledger-service";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const auth = await requireShopAuth(request);
    const data = await listCustomersWithSummary(auth.shopId, auth.ownerName);
    return NextResponse.json(data);
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("[/api/customers] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load customers" },
      { status: 500 }
    );
  }
}
