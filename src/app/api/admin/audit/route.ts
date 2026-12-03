import { NextResponse } from "next/server";
import { listAdminAuditLogs } from "@/lib/admin-service";
import { AuthError, ForbiddenError, requireAdminAuth } from "@/lib/auth-server";
import type { AdminAuditLog } from "@/lib/types";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    await requireAdminAuth(request);
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get("limit") || 50);
    const statusParam = url.searchParams.get("status");
    const kindParam = url.searchParams.get("kind");

    const status = statusParam === "ok" || statusParam === "error" ? statusParam : undefined;
    const kind: AdminAuditLog["kind"] | undefined =
      kindParam === "agent_call" || kindParam === "photo_import" || kindParam === "admin_action"
        ? kindParam
        : undefined;

    const data = await listAdminAuditLogs({
      limit: Number.isFinite(limit) ? limit : 50,
      status,
      kind,
    });
    return NextResponse.json(data);
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("[/api/admin/audit] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load audit logs" },
      { status: 500 }
    );
  }
}
