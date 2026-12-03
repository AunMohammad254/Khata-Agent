import { NextResponse } from "next/server";
import { AuthError, ForbiddenError, requireShopAuth } from "@/lib/auth-server";
import { draftReminder, getCustomerDetail, updateCustomerPhone } from "@/lib/ledger-service";
import type { ReminderTone } from "@/lib/types";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireShopAuth(request);
    const { id } = await context.params;
    const detail = await getCustomerDetail(auth.shopId, id);
    if (!detail) {
      return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    }

    const url = new URL(request.url);
    const toneParam = url.searchParams.get("tone");
    const tone: ReminderTone = toneParam === "firm" ? "firm" : "polite";
    const reminder = await draftReminder(auth.shopId, id, tone);

    return NextResponse.json({ ...detail, reminder });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("[/api/customers/[id]] GET Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load customer" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireShopAuth(request);
    const { id } = await context.params;
    const body = (await request.json()) as { phone?: string };
    if (!body.phone) {
      return NextResponse.json({ error: "phone is required" }, { status: 400 });
    }
    const updated = await updateCustomerPhone(auth.shopId, id, body.phone);
    return NextResponse.json({ customer: updated });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update customer" },
      { status: 400 }
    );
  }
}
