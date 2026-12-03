import { NextResponse } from "next/server";
import { updateShopStatus } from "@/lib/admin-service";
import { AuthError, ForbiddenError, requireAdminAuth } from "@/lib/auth-server";
import type { ShopStatus } from "@/lib/types";

export const runtime = "nodejs";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ shopId: string }> }
) {
  try {
    const admin = await requireAdminAuth(request);
    const { shopId } = await context.params;
    const body = (await request.json()) as { status?: string };
    if (body.status !== "active" && body.status !== "suspended") {
      return NextResponse.json(
        { error: "status must be 'active' or 'suspended'" },
        { status: 400 }
      );
    }
    const shop = await updateShopStatus({
      shopId,
      status: body.status as ShopStatus,
      actorUid: admin.shopId,
    });
    return NextResponse.json({ shop });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update shop status" },
      { status: 400 }
    );
  }
}
