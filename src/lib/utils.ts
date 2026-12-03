import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { ScriptLanguage } from "./types";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatPKR(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  const abs = Math.abs(safe).toLocaleString("en-PK");
  return safe < 0 ? `-Rs ${abs}` : `Rs ${abs}`;
}

export function formatRelativeTime(iso: string, lang: ScriptLanguage = "roman"): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));

  if (diffSec < 60) return lang === "urdu" ? "ابھی" : "Abhi";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return lang === "urdu" ? `${diffMin} منٹ پہلے` : `${diffMin}m pehle`;
  }
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) {
    return lang === "urdu" ? `${diffHrs} گھنٹے پہلے` : `${diffHrs}h pehle`;
  }
  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays === 1) return lang === "urdu" ? "کل" : "Kal";
  if (diffDays < 30) {
    return lang === "urdu" ? `${diffDays} دن پہلے` : `${diffDays} din pehle`;
  }
  const d = new Date(ts);
  return d.toLocaleDateString(lang === "urdu" ? "ur-PK" : "en-PK", {
    day: "numeric",
    month: "short",
  });
}

export function formatDateTime(iso: string, lang: ScriptLanguage = "roman"): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const d = new Date(ts);
  const now = new Date();
  const isToday =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();

  const timeStr = d.toLocaleTimeString("en-PK", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

  if (isToday) {
    return `${lang === "urdu" ? "آج" : "Aaj"}, ${timeStr}`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getDate() === yesterday.getDate() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getFullYear() === yesterday.getFullYear();

  if (isYesterday) {
    return `${lang === "urdu" ? "کل" : "Kal"}, ${timeStr}`;
  }
  return `${d.toLocaleDateString("en-PK", { day: "numeric", month: "short" })}, ${timeStr}`;
}
