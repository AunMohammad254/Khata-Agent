import { NextResponse } from "next/server";
import { recordAgentTelemetry } from "@/lib/admin-service";
import { AuthError, ForbiddenError, requireShopAuth } from "@/lib/auth-server";
import { runInBackground } from "@/lib/background";
import { importLedgerRows, listCustomersWithSummary } from "@/lib/ledger-service";
import type { ExtractedLedgerRow } from "@/lib/types";

export const runtime = "nodejs";

function formatServerTiming(authMs: number, dbMs: number, totalMs: number): string {
  return `auth;dur=${Math.max(0, Math.round(authMs))}, db;dur=${Math.max(0, Math.round(dbMs))}, total;dur=${Math.max(0, Math.round(totalMs))}`;
}

function isValidationError(err: unknown): boolean {
  if (err instanceof SyntaxError) return true;
  if (!(err instanceof Error)) return false;
  return /^(No ledger rows|Maximum 50 rows|Row \d+:|Amount must be|Customer name must be)/.test(
    err.message
  );
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  let authMs = 0;
  let dbMs = 0;

  try {
    const authStart = Date.now();
    const auth = await requireShopAuth(request);
    authMs = Date.now() - authStart;

    let body: {
      rows?: Array<Pick<ExtractedLedgerRow, "customerName" | "type" | "amount" | "item" | "note">>;
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON payload" },
        {
          status: 400,
          headers: { "Server-Timing": formatServerTiming(authMs, dbMs, Date.now() - startedAt) },
        }
      );
    }

    if (!body.rows || !Array.isArray(body.rows) || body.rows.length === 0) {
      return NextResponse.json(
        { error: "No rows provided" },
        {
          status: 400,
          headers: { "Server-Timing": formatServerTiming(authMs, dbMs, Date.now() - startedAt) },
        }
      );
    }

    const dbStart = Date.now();
    const result = await importLedgerRows(auth.shopId, body.rows);
    const summary = await listCustomersWithSummary(auth.shopId, auth.ownerName);
    dbMs = Date.now() - dbStart;

    const creditPKR = body.rows
      .filter((r) => r.type !== "payment")
      .reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const paymentPKR = body.rows
      .filter((r) => r.type === "payment")
      .reduce((s, r) => s + (Number(r.amount) || 0), 0);

    const latencyMs = Date.now() - startedAt;
    runInBackground(() =>
      recordAgentTelemetry({
        shopId: auth.shopId,
        kind: "photo_import",
        source: "photo",
        latencyMs,
        status: "ok",
        importedCount: result.importedCount,
        importedCreditPKR: creditPKR,
        importedPaymentPKR: paymentPKR,
      })
    );

    return NextResponse.json(
      { ...result, ...summary },
      {
        headers: { "Server-Timing": formatServerTiming(authMs, dbMs, latencyMs) },
      }
    );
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
    if (isValidationError(err)) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Invalid import rows" },
        { status: 400, headers }
      );
    }
    console.error("[/api/ledger/import] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to import rows" },
      { status: 500, headers }
    );
  }
}
