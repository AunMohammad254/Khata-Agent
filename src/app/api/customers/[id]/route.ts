import { NextResponse } from "next/server";
import { AuthError, ForbiddenError, requireShopAuth } from "@/lib/auth-server";
import { getCustomerDetail, updateCustomerPhone } from "@/lib/ledger-service";
import type { ReminderTone } from "@/lib/types";
import { buildReminderMessages, buildWhatsAppLink } from "@/lib/validation";

export const runtime = "nodejs";

function formatServerTiming(authMs: number, dbMs: number, totalMs: number): string {
  return `auth;dur=${Math.max(0, Math.round(authMs))}, db;dur=${Math.max(0, Math.round(dbMs))}, total;dur=${Math.max(0, Math.round(totalMs))}`;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const startedAt = Date.now();
  let authMs = 0;
  let dbMs = 0;

  try {
    const authStart = Date.now();
    const auth = await requireShopAuth(request);
    authMs = Date.now() - authStart;

    const { id } = await context.params;
    const dbStart = Date.now();
    const detail = await getCustomerDetail(auth.shopId, id);
    dbMs = Date.now() - dbStart;

    const timingHeader = {
      "Server-Timing": formatServerTiming(authMs, dbMs, Date.now() - startedAt),
    };

    if (!detail) {
      return NextResponse.json({ error: "Customer not found" }, { status: 404, headers: timingHeader });
    }

    const url = new URL(request.url);
    const toneParam = url.searchParams.get("tone");
    const tone: ReminderTone = toneParam === "firm" ? "firm" : "polite";

    const { messageUrdu, messageRoman } = buildReminderMessages(
      detail.customer.name,
      detail.customer.balance,
      auth.ownerName,
      tone
    );
    const waLink = buildWhatsAppLink(detail.customer.phone, messageUrdu);
    const reminder = {
      customerId: detail.customer.id,
      customerName: detail.customer.name,
      balance: detail.customer.balance,
      phone: detail.customer.phone,
      tone,
      messageUrdu,
      messageRoman,
      waLink,
    };

    return NextResponse.json(
      { ...detail, reminder },
      {
        headers: {
          "Server-Timing": formatServerTiming(authMs, dbMs, Date.now() - startedAt),
        },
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
    console.error("[/api/customers/[id]] GET Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load customer" },
      { status: 500, headers }
    );
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const startedAt = Date.now();
  let authMs = 0;
  let dbMs = 0;

  try {
    const authStart = Date.now();
    const auth = await requireShopAuth(request);
    authMs = Date.now() - authStart;

    const { id } = await context.params;
    const body = (await request.json()) as { phone?: string };
    if (!body.phone) {
      return NextResponse.json(
        { error: "phone is required" },
        {
          status: 400,
          headers: { "Server-Timing": formatServerTiming(authMs, dbMs, Date.now() - startedAt) },
        }
      );
    }
    const dbStart = Date.now();
    const updated = await updateCustomerPhone(auth.shopId, id, body.phone);
    dbMs = Date.now() - dbStart;
    return NextResponse.json(
      { customer: updated },
      {
        headers: { "Server-Timing": formatServerTiming(authMs, dbMs, Date.now() - startedAt) },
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
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update customer" },
      { status: 400, headers }
    );
  }
}
