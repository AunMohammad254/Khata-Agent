"use client";

import { useEffect } from "react";
import { useReportWebVitals } from "next/web-vitals";

const ALLOWED_METRICS = new Set(["LCP", "INP", "CLS", "TTFB", "FCP"]);
const SAMPLE_RATE = 0.25;

type NavigatorWithConnection = Navigator & {
  connection?: { effectiveType?: string };
};

export function RuntimeTelemetryAndPwa() {
  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" ||
      typeof window === "undefined" ||
      !("serviceWorker" in navigator)
    ) {
      return;
    }

    const register = () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Non-blocking: ignore SW registration failures on restricted webviews
      });
    };

    if (document.readyState === "complete") {
      register();
    } else {
      window.addEventListener("load", register, { once: true });
      return () => window.removeEventListener("load", register);
    }
  }, []);

  useReportWebVitals((metric) => {
    if (process.env.NODE_ENV !== "production") return;
    if (!ALLOWED_METRICS.has(metric.name)) return;
    if (Math.random() > SAMPLE_RATE) return;

    const effectiveType =
      typeof navigator !== "undefined"
        ? (navigator as NavigatorWithConnection).connection?.effectiveType
        : undefined;

    const payload = JSON.stringify({
      name: metric.name,
      value: Math.round(metric.name === "CLS" ? metric.value * 1000 : metric.value) / (metric.name === "CLS" ? 1000 : 1),
      rating: metric.rating,
      path: typeof window !== "undefined" ? window.location.pathname : "/",
      effectiveType: effectiveType || "unknown",
    });

    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([payload], { type: "application/json" });
      navigator.sendBeacon("/api/vitals", blob);
    }
  });

  return null;
}
