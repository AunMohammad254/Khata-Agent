import { NextResponse } from "next/server";
import { recordAgentTelemetry } from "@/lib/admin-service";
import { AuthError, ForbiddenError, requireShopAuth } from "@/lib/auth-server";
import { runInBackground } from "@/lib/background";
import { extractLedgerFromImage, runMunshiAgent } from "@/lib/munshi-agent";
import {
  RateLimitError,
  buildRateLimitHeaders,
  consumeAiRateLimit,
  formatRateLimitMessage,
  isUpstreamRateLimitError,
} from "@/lib/rate-limit";
import type { ScriptLanguage } from "@/lib/types";

export const runtime = "nodejs";

const MAX_TEXT_LENGTH = 1000;
const MAX_MEDIA_BYTES = 10 * 1024 * 1024;

export async function POST(request: Request) {
  const startedAt = Date.now();
  let shopId = "";
  let source: "voice" | "text" | "photo" = "text";
  let language: ScriptLanguage = "roman";

  try {
    const auth = await requireShopAuth(request);
    shopId = auth.shopId;
    const contentType = request.headers.get("content-type") || "";

    let sessionId = "default";
    let text: string | undefined;
    let audioFile: File | undefined;
    let imageFile: File | undefined;

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      sessionId = String(form.get("sessionId") || "default").slice(0, 64);
      language = form.get("language") === "urdu" ? "urdu" : "roman";

      const rawText = form.get("text");
      if (typeof rawText === "string" && rawText.trim()) {
        text = rawText.trim();
      }

      const rawAudio = form.get("audio");
      if (rawAudio instanceof File && rawAudio.size > 0) {
        if (rawAudio.size > MAX_MEDIA_BYTES) {
          return NextResponse.json({ error: "Audio clip is too large (max 10MB)." }, { status: 400 });
        }
        audioFile = rawAudio;
        source = "voice";
      }

      const rawImage = form.get("image");
      if (rawImage instanceof File && rawImage.size > 0) {
        if (rawImage.size > MAX_MEDIA_BYTES) {
          return NextResponse.json({ error: "Image is too large (max 10MB)." }, { status: 400 });
        }
        imageFile = rawImage;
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

    if (text && text.length > MAX_TEXT_LENGTH) {
      return NextResponse.json(
        { error: `Text command is too long (max ${MAX_TEXT_LENGTH} characters).` },
        { status: 400 }
      );
    }

    if (!imageFile && !audioFile && !text) {
      return NextResponse.json(
        { error: "Provide audio, text, or an image." },
        { status: 400 }
      );
    }

    const rateLimit = await consumeAiRateLimit(auth.shopId);
    const rateHeaders = buildRateLimitHeaders(rateLimit);

    if (imageFile) {
      const buf = Buffer.from(await imageFile.arrayBuffer());
      const extracted = await extractLedgerFromImage({
        base64: buf.toString("base64"),
        mimeType: imageFile.type || "image/jpeg",
        language,
      });
      const latencyMs = Date.now() - startedAt;
      runInBackground(() =>
        recordAgentTelemetry({
          shopId,
          kind: "agent_call",
          source: "photo",
          latencyMs,
          status: "ok",
          usage: extracted.usage,
        })
      );
      return NextResponse.json(
        {
          sessionId,
          reply: extracted.reply,
          actions: [],
          extractedRows: extracted.rows,
        },
        { headers: rateHeaders }
      );
    }

    let audio: { base64: string; mimeType: string } | undefined;
    if (audioFile) {
      const buf = Buffer.from(await audioFile.arrayBuffer());
      audio = {
        base64: buf.toString("base64"),
        mimeType: audioFile.type || "audio/webm",
      };
    }

    const result = await runMunshiAgent({
      shopId: auth.shopId,
      sessionId,
      language,
      text,
      audio,
    });

    const latencyMs = Date.now() - startedAt;
    runInBackground(() =>
      recordAgentTelemetry({
        shopId,
        kind: "agent_call",
        source,
        latencyMs,
        status: "ok",
        actions: result.actions,
        usage: result.usage,
      })
    );

    return NextResponse.json(result, { headers: rateHeaders });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof RateLimitError) {
      if (shopId) {
        const latencyMs = Date.now() - startedAt;
        runInBackground(() =>
          recordAgentTelemetry({
            shopId,
            kind: "agent_call",
            source,
            latencyMs,
            status: "error",
            errorCode: "RATE_LIMITED",
          })
        );
      }
      return NextResponse.json(
        {
          error: formatRateLimitMessage(err.meta, language),
          code: "RATE_LIMITED",
          window: err.meta.window,
          retryAfterSec: err.meta.retryAfterSec,
        },
        { status: 429, headers: buildRateLimitHeaders(err.meta) }
      );
    }
    if (isUpstreamRateLimitError(err)) {
      if (shopId) {
        const latencyMs = Date.now() - startedAt;
        runInBackground(() =>
          recordAgentTelemetry({
            shopId,
            kind: "agent_call",
            source,
            latencyMs,
            status: "error",
            errorCode: "UPSTREAM_RATE_LIMITED",
          })
        );
      }
      const retryAfterSec = 30;
      return NextResponse.json(
        {
          error: formatRateLimitMessage({ window: "minute", retryAfterSec }, language),
          code: "UPSTREAM_RATE_LIMITED",
          window: "minute",
          retryAfterSec,
        },
        { status: 429, headers: { "Retry-After": String(retryAfterSec) } }
      );
    }
    if (shopId) {
      const latencyMs = Date.now() - startedAt;
      const errorCode = err instanceof Error ? err.name || err.message : "AGENT_ERROR";
      runInBackground(() =>
        recordAgentTelemetry({
          shopId,
          kind: "agent_call",
          source,
          latencyMs,
          status: "error",
          errorCode,
        })
      );
    }
    console.error("[/api/agent] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Agent request failed" },
      { status: 500 }
    );
  }
}
