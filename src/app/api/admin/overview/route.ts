import { NextResponse } from "next/server";
import { getAdminOverview } from "@/lib/admin-service";
import { AuthError, ForbiddenError, requireAdminAuth } from "@/lib/auth-server";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    await requireAdminAuth(request);
    const url = new URL(request.url);
    const days = Number(url.searchParams.get("days") || 14);
    const overview = await getAdminOverview(Number.isFinite(days) ? days : 14);
    return NextResponse.json(overview);
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("[/api/admin/overview] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load admin overview" },
      { status: 500 }
    );
  }
}
