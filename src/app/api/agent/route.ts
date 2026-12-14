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
import type { AgentStreamEvent, ScriptLanguage } from "@/lib/types";

export const runtime = "nodejs";

const MAX_TEXT_LENGTH = 1500;
const MAX_MULTIPART_BYTES = 3 * 1024 * 1024;
const MAX_JSON_BYTES = 16 * 1024;
const MAX_AUDIO_BYTES = 1_500_000;
const MAX_IMAGE_BYTES = 2_500_000;

const ALLOWED_AUDIO_MIMES = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/aac",
  "audio/x-m4a",
  "audio/mp3",
]);

const ALLOWED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

function normalizeMimeType(raw?: string): string {
  return (raw || "").split(";")[0].trim().toLowerCase();
}

function formatServerTiming(authMs: number, aiMs: number, totalMs: number): string {
  return `auth;dur=${Math.max(0, Math.round(authMs))}, ai;dur=${Math.max(0, Math.round(aiMs))}, total;dur=${Math.max(0, Math.round(totalMs))}`;
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  let authMs = 0;
  let aiMs = 0;
  let shopId = "";
  let source: "voice" | "text" | "photo" = "text";
  let language: ScriptLanguage = "roman";

  try {
    const contentType = request.headers.get("content-type") || "";
    const isMultipart = contentType.includes("multipart/form-data");

    const rawContentLength = request.headers.get("content-length");
    if (rawContentLength !== null) {
      const contentLength = Number(rawContentLength);
      const maxBodyBytes = isMultipart ? MAX_MULTIPART_BYTES : MAX_JSON_BYTES;
      if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
        return NextResponse.json(
          {
            error: isMultipart
              ? "Upload payload is too large (max 3MB)."
              : "Request body is too large (max 16KB).",
          },
          {
            status: 413,
            headers: { "Server-Timing": formatServerTiming(authMs, aiMs, Date.now() - startedAt) },
          }
        );
      }
    }

    const authStart = Date.now();
    const auth = await requireShopAuth(request);
    authMs = Date.now() - authStart;
    shopId = auth.shopId;

    let sessionId = "default";
    let text: string | undefined;
    let audioFile: File | undefined;
    let audioMimeType = "audio/webm";
    let imageFile: File | undefined;
    let imageMimeType = "image/jpeg";

    if (isMultipart) {
      const form = await request.formData();
      sessionId = String(form.get("sessionId") || "default").slice(0, 64);
      language = form.get("language") === "urdu" ? "urdu" : "roman";

      const rawText = form.get("text");
      if (typeof rawText === "string" && rawText.trim()) {
        text = rawText.trim();
      }

      const rawAudio = form.get("audio");
      if (rawAudio instanceof File && rawAudio.size > 0) {
        if (rawAudio.size > MAX_AUDIO_BYTES) {
          return NextResponse.json(
            { error: "Audio clip is too large (max 1.5MB)." },
            {
              status: 413,
              headers: {
                "Server-Timing": formatServerTiming(authMs, aiMs, Date.now() - startedAt),
              },
            }
          );
        }
        const normalizedAudioMime = normalizeMimeType(rawAudio.type);
        if (normalizedAudioMime && !ALLOWED_AUDIO_MIMES.has(normalizedAudioMime)) {
          return NextResponse.json(
            { error: `Unsupported audio format: ${normalizedAudioMime}` },
            {
              status: 400,
              headers: {
                "Server-Timing": formatServerTiming(authMs, aiMs, Date.now() - startedAt),
              },
            }
          );
        }
        audioMimeType = normalizedAudioMime || "audio/webm";
        audioFile = rawAudio;
        source = "voice";
      }

      const rawImage = form.get("image");
      if (rawImage instanceof File && rawImage.size > 0) {
        if (rawImage.size > MAX_IMAGE_BYTES) {
          return NextResponse.json(
            { error: "Image is too large (max 2.5MB)." },
            {
              status: 413,
              headers: {
                "Server-Timing": formatServerTiming(authMs, aiMs, Date.now() - startedAt),
              },
            }
          );
        }
        const normalizedImageMime = normalizeMimeType(rawImage.type);
        if (normalizedImageMime && !ALLOWED_IMAGE_MIMES.has(normalizedImageMime)) {
          return NextResponse.json(
            { error: `Unsupported image format: ${normalizedImageMime}` },
            {
              status: 400,
              headers: {
                "Server-Timing": formatServerTiming(authMs, aiMs, Date.now() - startedAt),
              },
            }
          );
        }
        imageMimeType = normalizedImageMime || "image/jpeg";
        imageFile = rawImage;
        source = "photo";
      }
    } else {
      const rawBody = await request.text();
      if (Buffer.byteLength(rawBody, "utf8") > MAX_JSON_BYTES) {
        return NextResponse.json(
          { error: "Request body is too large (max 16KB)." },
          {
            status: 413,
            headers: {
              "Server-Timing": formatServerTiming(authMs, aiMs, Date.now() - startedAt),
            },
          }
        );
      }
      const body = (rawBody ? JSON.parse(rawBody) : {}) as Record<string, unknown>;
      sessionId = String(body.sessionId || "default").slice(0, 64);
      language = body.language === "urdu" ? "urdu" : "roman";
      if (typeof body.text === "string" && body.text.trim()) {
        text = body.text.trim();
      }
    }

    if (text && text.length > MAX_TEXT_LENGTH) {
      return NextResponse.json(
        { error: `Text command is too long (max ${MAX_TEXT_LENGTH} characters).` },
        {
          status: 400,
          headers: { "Server-Timing": formatServerTiming(authMs, aiMs, Date.now() - startedAt) },
        }
      );
    }

    if (!imageFile && !audioFile && !text) {
      return NextResponse.json(
        { error: "Provide audio, text, or an image." },
        {
          status: 400,
          headers: { "Server-Timing": formatServerTiming(authMs, aiMs, Date.now() - startedAt) },
        }
      );
    }

    const rateLimit = await consumeAiRateLimit(auth.shopId);
    const rateHeaders = buildRateLimitHeaders(rateLimit);

    if (imageFile) {
      const buf = Buffer.from(await imageFile.arrayBuffer());
      const aiStart = Date.now();
      const extracted = await extractLedgerFromImage({
        base64: buf.toString("base64"),
        mimeType: imageMimeType,
        language,
      });
      aiMs = Date.now() - aiStart;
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
        {
          headers: {
            ...rateHeaders,
            "Server-Timing": formatServerTiming(authMs, aiMs, latencyMs),
          },
        }
      );
    }

    let audio: { base64: string; mimeType: string } | undefined;
    if (audioFile) {
      const buf = Buffer.from(await audioFile.arrayBuffer());
      audio = {
        base64: buf.toString("base64"),
        mimeType: audioMimeType,
      };
    }

    const acceptHeader = request.headers.get("accept") || "";
    const wantsSse = acceptHeader.includes("text/event-stream");

    if (wantsSse) {
      const encoder = new TextEncoder();
      const formatFrame = (event: AgentStreamEvent) =>
        encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);

      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const aiStart = Date.now();
          let closed = false;
          const safeEnqueue = (event: AgentStreamEvent) => {
            if (closed) return;
            try {
              controller.enqueue(formatFrame(event));
            } catch {
              closed = true;
            }
          };

          try {
            const result = await runMunshiAgent({
              shopId: auth.shopId,
              sessionId,
              language,
              text,
              audio,
              onEvent: safeEnqueue,
            });
            aiMs = Date.now() - aiStart;
            const latencyMs = Date.now() - startedAt;
            safeEnqueue({ type: "done", response: result });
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
          } catch (streamErr) {
            const latencyMs = Date.now() - startedAt;
            if (isUpstreamRateLimitError(streamErr)) {
              const retryAfterSec = 30;
              safeEnqueue({
                type: "error",
                error: formatRateLimitMessage({ window: "minute", retryAfterSec }, language),
                code: "UPSTREAM_RATE_LIMITED",
                retryAfterSec,
              });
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
            } else {
              const errorCode =
                streamErr instanceof Error ? streamErr.name || streamErr.message : "AGENT_ERROR";
              safeEnqueue({
                type: "error",
                error: streamErr instanceof Error ? streamErr.message : "Agent request failed",
                code: errorCode,
              });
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
          } finally {
            if (!closed) {
              closed = true;
              try {
                controller.close();
              } catch {
                // Stream already closed by client disconnect
              }
            }
          }
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-store, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
          ...rateHeaders,
          "Server-Timing": formatServerTiming(authMs, 0, Date.now() - startedAt),
        },
      });
    }

    const aiStart = Date.now();
    const result = await runMunshiAgent({
      shopId: auth.shopId,
      sessionId,
      language,
      text,
      audio,
    });
    aiMs = Date.now() - aiStart;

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

    return NextResponse.json(result, {
      headers: {
        ...rateHeaders,
        "Server-Timing": formatServerTiming(authMs, aiMs, latencyMs),
      },
    });
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const timingHeader = { "Server-Timing": formatServerTiming(authMs, aiMs, latencyMs) };
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401, headers: timingHeader });
    }
    if (err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403, headers: timingHeader });
    }
    if (err instanceof RateLimitError) {
      if (shopId) {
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
        { status: 429, headers: { ...buildRateLimitHeaders(err.meta), ...timingHeader } }
      );
    }
    if (isUpstreamRateLimitError(err)) {
      if (shopId) {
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
        { status: 429, headers: { "Retry-After": String(retryAfterSec), ...timingHeader } }
      );
    }
    if (shopId) {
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
      { status: 500, headers: timingHeader }
    );
  }
}
