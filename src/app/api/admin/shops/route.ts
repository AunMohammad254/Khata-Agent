import { NextResponse } from "next/server";
import { listAdminShops } from "@/lib/admin-service";
import { AuthError, ForbiddenError, requireAdminAuth } from "@/lib/auth-server";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    await requireAdminAuth(request);
    const url = new URL(request.url);
    const search = url.searchParams.get("search") || undefined;
    const limit = Number(url.searchParams.get("limit") || 50);
    const data = await listAdminShops({
      search,
      limit: Number.isFinite(limit) ? limit : 50,
    });
    return NextResponse.json(data);
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("[/api/admin/shops] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to list shops" },
      { status: 500 }
    );
  }
}
