import { NextResponse } from "next/server";

export const runtime = "nodejs";

const ALLOWED_METRICS = new Set(["LCP", "INP", "CLS", "TTFB", "FCP"]);
const ALLOWED_RATINGS = new Set(["good", "needs-improvement", "poor"]);
const MAX_BODY_BYTES = 2048;

export async function POST(request: Request) {
  const contentLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  }

  let body: {
    name?: unknown;
    value?: unknown;
    rating?: unknown;
    path?: unknown;
    effectiveType?: unknown;
  };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (
    typeof body.name !== "string" ||
    !ALLOWED_METRICS.has(body.name) ||
    typeof body.value !== "number" ||
    !Number.isFinite(body.value) ||
    body.value < 0
  ) {
    return NextResponse.json({ error: "Invalid web vital metric" }, { status: 400 });
  }

  const rating =
    typeof body.rating === "string" && ALLOWED_RATINGS.has(body.rating)
      ? body.rating
      : "unknown";
  const path = typeof body.path === "string" ? body.path.slice(0, 120) : "/";
  const effectiveType =
    typeof body.effectiveType === "string" ? body.effectiveType.slice(0, 24) : "unknown";

  // Structured Cloud Logging JSON entry (PII-free)
  console.log(
    JSON.stringify({
      severity: "INFO",
      type: "web_vital",
      name: body.name,
      value: body.value,
      rating,
      path,
      effectiveType,
    })
  );

  return new NextResponse(null, {
    status: 204,
    headers: { "Cache-Control": "no-store" },
  });
}
