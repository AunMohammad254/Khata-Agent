import { NextResponse } from "next/server";
import { recordAgentTelemetry } from "@/lib/admin-service";
import { AuthError, ForbiddenError, requireShopAuth } from "@/lib/auth-server";
import { runInBackground } from "@/lib/background";
import { importLedgerRows, listCustomersWithSummary } from "@/lib/ledger-service";
import type { ExtractedLedgerRow } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const startedAt = Date.now();
  try {
    const auth = await requireShopAuth(request);
    const body = (await request.json()) as {
      rows?: Array<Pick<ExtractedLedgerRow, "customerName" | "type" | "amount" | "item" | "note">>;
    };
    if (!body.rows || !Array.isArray(body.rows) || body.rows.length === 0) {
      return NextResponse.json({ error: "No rows provided" }, { status: 400 });
    }
    const result = await importLedgerRows(auth.shopId, body.rows);
    const summary = await listCustomersWithSummary(auth.shopId, auth.ownerName);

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

    return NextResponse.json({ ...result, ...summary });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("[/api/ledger/import] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to import rows" },
      { status: 400 }
    );
  }
}
