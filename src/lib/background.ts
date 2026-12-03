import { after } from "next/server";

/**
 * Schedules non-critical background work (such as telemetry and audit writes)
 * via Next.js 15 `after()` so HTTP responses flush immediately without waiting
 * on background I/O. Safely falls back to fire-and-forget outside a Next.js
 * request scope (e.g. unit tests calling route handlers directly). Never throws.
 */
export function runInBackground(task: () => Promise<unknown>): void {
  const safeRun = () => {
    try {
      return Promise.resolve(task()).catch((err) => {
        console.warn("[background] Non-fatal task failure:", err);
      });
    } catch (err) {
      console.warn("[background] Non-fatal task failure:", err);
      return Promise.resolve();
    }
  };

  try {
    if (typeof after === "function") {
      after(safeRun);
      return;
    }
  } catch {
    // Outside a Next.js request scope (e.g. bun test) — fall back below.
  }

  void safeRun();
}
