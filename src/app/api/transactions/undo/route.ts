import { NextResponse } from "next/server";
import { recordAgentTelemetry } from "@/lib/admin-service";
import { AuthError, ForbiddenError, requireShopAuth } from "@/lib/auth-server";
import { runInBackground } from "@/lib/background";
import { getAdminDb } from "@/lib/firebase-admin";
import { undoLastTransaction } from "@/lib/ledger-service";
import type {
  Customer,
  ExecutedAction,
  ScriptLanguage,
  UndoTransactionResponse,
} from "@/lib/types";

export const runtime = "nodejs";

function formatServerTiming(authMs: number, dbMs: number, totalMs: number): string {
  return `auth;dur=${Math.max(0, Math.round(authMs))}, db;dur=${Math.max(0, Math.round(dbMs))}, total;dur=${Math.max(0, Math.round(totalMs))}`;
}

function toIso(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null && "toDate" in value) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

function mapCustomerDoc(id: string, data: FirebaseFirestore.DocumentData): Customer {
  return {
    id,
    name: String(data.name ?? ""),
    aliases: Array.isArray(data.aliases) ? data.aliases.map(String) : [],
    phone: typeof data.phone === "string" && data.phone ? data.phone : undefined,
    balance: typeof data.balance === "number" ? Math.round(data.balance) : 0,
    lastActivityAt: toIso(data.lastActivityAt),
    lastItem: typeof data.lastItem === "string" && data.lastItem ? data.lastItem : undefined,
    lastTxType:
      data.lastTxType === "credit" || data.lastTxType === "payment" ? data.lastTxType : undefined,
    createdAt: toIso(data.createdAt),
  };
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  let authMs = 0;
  let dbMs = 0;

  try {
    const authStart = Date.now();
    const auth = await requireShopAuth(request);
    authMs = Date.now() - authStart;

    let language: ScriptLanguage = "roman";
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      try {
        const body = (await request.json()) as { language?: unknown };
        if (body?.language === "urdu") language = "urdu";
      } catch {
        // Optional body may be empty
      }
    }

    const dbStart = Date.now();
    const undone = await undoLastTransaction(auth.shopId);

    if (!undone.undone) {
      dbMs = Date.now() - dbStart;
      const totalMs = Date.now() - startedAt;
      const replyUrdu = "واپس کرنے کے لیے کوئی حالیہ اندراج نہیں ملا۔";
      const replyRoman = "Wapas karne ke liye koi haaliya entry nahi mili.";
      const payload: UndoTransactionResponse = {
        ok: true,
        undone: false,
        reply: language === "urdu" ? replyUrdu : replyRoman,
        replyUrdu,
        replyRoman,
      };
      return NextResponse.json(payload, {
        headers: { "Server-Timing": formatServerTiming(authMs, dbMs, totalMs) },
      });
    }

    const shopDocRef = getAdminDb().collection("shops").doc(auth.shopId);
    const [custSnap, txSnap] = await Promise.all([
      shopDocRef.collection("customers").doc(undone.customerId).get(),
      shopDocRef.collection("transactions").doc(undone.transactionId).get(),
    ]);
    dbMs = Date.now() - dbStart;

    const nowIso = new Date().toISOString();
    const customer: Customer = custSnap.exists
      ? mapCustomerDoc(custSnap.id, custSnap.data()!)
      : {
          id: undone.customerId,
          name: undone.customerName,
          aliases: [],
          balance: undone.newBalance,
          lastActivityAt: nowIso,
          createdAt: nowIso,
        };

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const txCreatedAt = txSnap.exists ? toIso(txSnap.data()?.createdAt) : nowIso;
    const isTodayTx = txCreatedAt >= startOfToday.toISOString();

    const balanceDelta = undone.reversedType === "credit" ? -undone.amount : undone.amount;
    const summaryDelta = {
      balanceDelta,
      todayVasooliDelta: isTodayTx && undone.reversedType === "payment" ? -undone.amount : 0,
      todayCreditDelta: isTodayTx && undone.reversedType === "credit" ? -undone.amount : 0,
    };

    const amtStr = undone.amount.toLocaleString("en-PK");
    const balStr = undone.newBalance.toLocaleString("en-PK");
    const action: ExecutedAction = {
      tool: "undo_last",
      summary: `Undo: Rs ${amtStr} ${undone.customerName}`,
      customerId: undone.customerId,
      customerName: undone.customerName,
      type: undone.reversedType,
      amount: undone.amount,
      ...(undone.item ? { item: undone.item } : {}),
    };

    const replyUrdu = `${undone.customerName} کی آخری ${undone.reversedType === "credit" ? "ادھار" : "وصولی"} Rs ${amtStr} واپس کر دی گئی۔ اب باقی Rs ${balStr} ہیں۔`;
    const replyRoman = `${undone.customerName} ki aakhri ${undone.reversedType === "credit" ? "udhaar" : "vasooli"} Rs ${amtStr} wapas kar di gayi. Ab baqi Rs ${balStr} hain.`;

    const totalMs = Date.now() - startedAt;
    runInBackground(() =>
      recordAgentTelemetry({
        shopId: auth.shopId,
        kind: "agent_call",
        source: "text",
        latencyMs: totalMs,
        status: "ok",
        actions: [action],
      })
    );

    const payload: UndoTransactionResponse = {
      ok: true,
      undone: true,
      action,
      customer,
      summaryDelta,
      reply: language === "urdu" ? replyUrdu : replyRoman,
      replyUrdu,
      replyRoman,
    };

    return NextResponse.json(payload, {
      headers: { "Server-Timing": formatServerTiming(authMs, dbMs, totalMs) },
    });
  } catch (err) {
    const totalMs = Date.now() - startedAt;
    const headers = { "Server-Timing": formatServerTiming(authMs, dbMs, totalMs) };
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401, headers });
    }
    if (err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403, headers });
    }
    console.error("[/api/transactions/undo] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to undo last transaction" },
      { status: 500, headers }
    );
  }
}
