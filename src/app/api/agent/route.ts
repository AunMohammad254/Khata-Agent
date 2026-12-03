import { NextResponse } from "next/server";
import { recordAgentTelemetry } from "@/lib/admin-service";
import { AuthError, ForbiddenError, requireShopAuth } from "@/lib/auth-server";
import { extractLedgerFromImage, runMunshiAgent } from "@/lib/munshi-agent";
import type { ScriptLanguage } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const startedAt = Date.now();
  let shopId = "";
  let source: "voice" | "text" | "photo" = "text";

  try {
    const auth = await requireShopAuth(request);
    shopId = auth.shopId;
    const contentType = request.headers.get("content-type") || "";

    let sessionId = "default";
    let language: ScriptLanguage = "roman";
    let text: string | undefined;
    let audio: { base64: string; mimeType: string } | undefined;
    let image: { base64: string; mimeType: string } | undefined;

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      sessionId = String(form.get("sessionId") || "default").slice(0, 64);
      language = form.get("language") === "urdu" ? "urdu" : "roman";

      const rawText = form.get("text");
      if (typeof rawText === "string" && rawText.trim()) {
        text = rawText.trim();
      }

      const audioFile = form.get("audio");
      if (audioFile instanceof File && audioFile.size > 0) {
        if (audioFile.size > 10 * 1024 * 1024) {
          return NextResponse.json({ error: "Audio clip is too large (max 10MB)." }, { status: 400 });
        }
        const buf = Buffer.from(await audioFile.arrayBuffer());
        audio = {
          base64: buf.toString("base64"),
          mimeType: audioFile.type || "audio/webm",
        };
        source = "voice";
      }

      const imageFile = form.get("image");
      if (imageFile instanceof File && imageFile.size > 0) {
        if (imageFile.size > 10 * 1024 * 1024) {
          return NextResponse.json({ error: "Image is too large (max 10MB)." }, { status: 400 });
        }
        const buf = Buffer.from(await imageFile.arrayBuffer());
        image = {
          base64: buf.toString("base64"),
          mimeType: imageFile.type || "image/jpeg",
        };
        source = "photo";
      }
    } else {
      const body = (await request.json()) as Record<string, unknown>;
      sessionId = String(body.sessionId || "default").slice(0, 64);
      language = body.language === "urdu" ? "urdu" : "roman";
      if (typeof body.text === "string" && body.text.trim()) {
        text = body.text.trim();
      }
    }

    if (image) {
      const extracted = await extractLedgerFromImage({
        base64: image.base64,
        mimeType: image.mimeType,
        language,
      });
      await recordAgentTelemetry({
        shopId,
        kind: "agent_call",
        source: "photo",
        latencyMs: Date.now() - startedAt,
        status: "ok",
      });
      return NextResponse.json({
        sessionId,
        reply: extracted.reply,
        actions: [],
        extractedRows: extracted.rows,
      });
    }

    if (!audio && !text) {
      return NextResponse.json(
        { error: "Provide audio, text, or an image." },
        { status: 400 }
      );
    }

    const result = await runMunshiAgent({
      shopId: auth.shopId,
      sessionId,
      language,
      text,
      audio,
    });

    await recordAgentTelemetry({
      shopId,
      kind: "agent_call",
      source,
      latencyMs: Date.now() - startedAt,
      status: "ok",
      actions: result.actions,
    });

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (shopId) {
      await recordAgentTelemetry({
        shopId,
        kind: "agent_call",
        source,
        latencyMs: Date.now() - startedAt,
        status: "error",
        errorCode: err instanceof Error ? err.name || err.message : "AGENT_ERROR",
      });
    }
    console.error("[/api/agent] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Agent request failed" },
      { status: 500 }
    );
  }
}
