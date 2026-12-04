import { NextResponse } from "next/server";
import { AuthError, ForbiddenError, requireShopAuth } from "@/lib/auth-server";
import { listCustomersWithSummary } from "@/lib/ledger-service";

export const runtime = "nodejs";

function formatServerTiming(authMs: number, dbMs: number, totalMs: number): string {
  return `auth;dur=${Math.max(0, Math.round(authMs))}, db;dur=${Math.max(0, Math.round(dbMs))}, total;dur=${Math.max(0, Math.round(totalMs))}`;
}

export async function GET(request: Request) {
  const startedAt = Date.now();
  let authMs = 0;
  let dbMs = 0;

  try {
    const authStart = Date.now();
    const auth = await requireShopAuth(request);
    authMs = Date.now() - authStart;

    const dbStart = Date.now();
    const data = await listCustomersWithSummary(auth.shopId, auth.ownerName);
    dbMs = Date.now() - dbStart;

    let latestActivity = "";
    for (const c of data.customers) {
      if (c.lastActivityAt > latestActivity) latestActivity = c.lastActivityAt;
    }
    const etag = `W/"${data.totalBaqi}-${data.todayVasooli}-${data.todayCredit}-${data.customers.length}-${latestActivity}"`;
    const totalMs = Date.now() - startedAt;

    const headers = {
      "Cache-Control": "private, max-age=15, stale-while-revalidate=30",
      ETag: etag,
      Vary: "Authorization",
      "Server-Timing": formatServerTiming(authMs, dbMs, totalMs),
    };

    const ifNoneMatch = request.headers.get("if-none-match");
    if (
      ifNoneMatch &&
      ifNoneMatch.split(",").some((tag) => tag.trim() === etag || tag.trim() === "*")
    ) {
      return new NextResponse(null, { status: 304, headers });
    }

    return NextResponse.json(data, { headers });
  } catch (err) {
    const headers = {
      "Server-Timing": formatServerTiming(authMs, dbMs, Date.now() - startedAt),
    };
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401, headers });
    }
    if (err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403, headers });
    }
    console.error("[/api/customers] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load customers" },
      { status: 500, headers }
    );
  }
}
