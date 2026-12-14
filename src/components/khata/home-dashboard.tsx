"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  Camera,
  ChevronDown,
  Eye,
  EyeOff,
  Keyboard,
  LogOut,
  MessageCircle,
  Moon,
  Search,
  Sparkles,
  Sun,
  Volume2,
} from "lucide-react";
import { useAppPreferences } from "@/components/providers/app-preferences-provider";
import { useAuth } from "@/components/providers/auth-provider";
import { BrandMark } from "@/components/ui/brand-mark";
import { MorphingDynamicIsland, type IslandState } from "@/components/ui/morphing-dynamic-island";
import { NumberTicker } from "@/components/ui/number-ticker";
import { VoiceOrb, type VoiceOrbMode } from "@/components/ui/voice-orb";
import type {
  AgentResponse,
  AgentStreamEvent,
  Customer,
  CustomerListResponse,
  ScriptLanguage,
  UndoTransactionResponse,
} from "@/lib/types";
import { formatPKR, formatRelativeTime } from "@/lib/utils";
import { buildReminderMessages, buildWhatsAppLink } from "@/lib/validation";

const KeyboardDrawer = dynamic(
  () => import("@/components/khata/keyboard-drawer").then((m) => m.KeyboardDrawer),
  { ssr: false }
);
const PhotoImportModal = dynamic(
  () => import("@/components/khata/photo-import-modal").then((m) => m.PhotoImportModal),
  { ssr: false }
);
const VoiceStageOverlay = dynamic(
  () => import("@/components/khata/voice-stage-overlay").then((m) => m.VoiceStageOverlay),
  { ssr: false }
);

type SortMode = "amount" | "oldest" | "all";

const MAX_RECORDING_SECONDS = 30;
const VOICE_AUDIO_BPS = 20_000;
const CUSTOMER_PAGE_SIZE = 30;

function readCachedSummary(cacheKey: string | null): CustomerListResponse | null {
  if (!cacheKey || typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(cacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CustomerListResponse> | null;
    if (
      parsed &&
      typeof parsed.shopName === "string" &&
      typeof parsed.totalBaqi === "number" &&
      Array.isArray(parsed.customers)
    ) {
      return {
        shopName: parsed.shopName,
        totalBaqi: parsed.totalBaqi,
        todayVasooli: typeof parsed.todayVasooli === "number" ? parsed.todayVasooli : 0,
        todayCredit: typeof parsed.todayCredit === "number" ? parsed.todayCredit : 0,
        owedCount: typeof parsed.owedCount === "number" ? parsed.owedCount : 0,
        customers: parsed.customers,
      };
    }
  } catch {
    // Ignore storage/parse errors
  }
  return null;
}

function writeCachedSummary(cacheKey: string | null, data: CustomerListResponse): void {
  if (!cacheKey || typeof window === "undefined") return;
  try {
    localStorage.setItem(cacheKey, JSON.stringify(data));
  } catch {
    // Ignore quota/storage errors
  }
}

function applySummaryPatch(
  prev: CustomerListResponse,
  affectedCustomers?: Customer[],
  summaryDelta?: { balanceDelta: number; todayVasooliDelta: number; todayCreditDelta: number }
): CustomerListResponse {
  let nextCustomers = prev.customers;
  if (affectedCustomers && affectedCustomers.length > 0) {
    const byId = new Map<string, Customer>();
    for (const c of prev.customers) byId.set(c.id, c);
    for (const updated of affectedCustomers) byId.set(updated.id, updated);
    nextCustomers = Array.from(byId.values());
  }

  const totalBaqi =
    affectedCustomers && affectedCustomers.length > 0
      ? nextCustomers.reduce((sum, c) => sum + (c.balance > 0 ? c.balance : 0), 0)
      : Math.max(0, prev.totalBaqi + (summaryDelta?.balanceDelta ?? 0));
  const owedCount =
    affectedCustomers && affectedCustomers.length > 0
      ? nextCustomers.filter((c) => c.balance > 0).length
      : prev.owedCount;

  return {
    ...prev,
    customers: nextCustomers,
    totalBaqi,
    owedCount,
    todayVasooli: Math.max(0, prev.todayVasooli + (summaryDelta?.todayVasooliDelta ?? 0)),
    todayCredit: Math.max(0, prev.todayCredit + (summaryDelta?.todayCreditDelta ?? 0)),
  };
}

interface CustomerRowProps {
  customer: Customer;
  isExpanded: boolean;
  hideBalance: boolean;
  language: ScriptLanguage;
  shopName: string;
  clearedLabel: string;
  whatsappReminderLabel: string;
  hisaabDekheinLabel: string;
  onToggle: (id: string) => void;
}

const CustomerRow = React.memo(function CustomerRow({
  customer: c,
  isExpanded,
  hideBalance,
  language,
  shopName,
  clearedLabel,
  whatsappReminderLabel,
  hisaabDekheinLabel,
  onToggle,
}: CustomerRowProps) {
  const isCleared = c.balance <= 0;
  const waLink = React.useMemo(() => {
    if (!isExpanded) return "";
    const { messageUrdu } = buildReminderMessages(c.name, c.balance, shopName, "polite");
    return buildWhatsAppLink(c.phone, messageUrdu);
  }, [isExpanded, c.name, c.balance, c.phone, shopName]);

  return (
    <div
      onClick={() => onToggle(c.id)}
      style={{ contentVisibility: "auto", containIntrinsicSize: "auto 78px" }}
      className={`spotlight-card cursor-pointer rounded-2xl border bg-card p-4 ${
        isExpanded ? "spotlight-card-active" : "border-border"
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl border border-border bg-secondary text-sm font-bold text-foreground">
            {c.name.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-[15px] font-semibold text-foreground">{c.name}</h3>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {c.lastItem ? `${c.lastItem} · ` : ""}
              {formatRelativeTime(c.lastActivityAt, language)}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2" dir="ltr">
          {isCleared ? (
            <span className="rounded-full bg-[var(--wapas-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--wapas)]">
              {clearedLabel}
            </span>
          ) : (
            <span className="ltr-nums text-[15px] font-bold text-[var(--udhaar)]">
              {hideBalance ? "Rs •••" : formatPKR(c.balance)}
            </span>
          )}
          <ChevronDown
            className={`size-4 text-muted-foreground transition-transform duration-200 ${
              isExpanded ? "rotate-180" : ""
            }`}
          />
        </div>
      </div>

      {/* Smooth Inline Expanded Actions (CSS grid-template-rows, zero Framer layout projection) */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
          isExpanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        }`}
      >
        <div className="overflow-hidden">
          {isExpanded && (
            <div className="mt-3.5 grid grid-cols-2 gap-2 border-t border-border pt-3.5">
              <a
                href={waLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 text-xs font-bold text-emerald-950 transition hover:bg-emerald-400"
              >
                <MessageCircle className="size-4" />
                <span className="truncate">{whatsappReminderLabel}</span>
              </a>
              <Link
                href={`/customers/${c.id}`}
                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-border bg-secondary px-3 text-xs font-semibold text-foreground transition hover:border-emerald-500/50"
              >
                <span className="truncate">{hisaabDekheinLabel}</span>
                <ArrowRight className="size-3.5" />
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

export function HomeDashboard() {
  const { theme, language, copy, toggleTheme, setLanguage, speakText, stopSpeaking } =
    useAppPreferences();
  const { user, authedFetch, signOut } = useAuth();
  const summaryCacheKey = user?.uid ? `khata-summary-v1:${user.uid}` : null;

  const initialCachedRef = React.useRef<CustomerListResponse | null | undefined>(undefined);
  if (initialCachedRef.current === undefined) {
    initialCachedRef.current = readCachedSummary(summaryCacheKey);
  }

  const [summary, setSummaryState] = React.useState<CustomerListResponse>(
    () =>
      initialCachedRef.current ?? {
        shopName: copy.defaultShopName,
        totalBaqi: 0,
        todayVasooli: 0,
        todayCredit: 0,
        owedCount: 0,
        customers: [],
      }
  );
  const [loading, setLoading] = React.useState(() => initialCachedRef.current === null);
  const [seeding, setSeeding] = React.useState(false);
  const [hideBalance, setHideBalance] = React.useState(false);
  const [sortMode, setSortMode] = React.useState<SortMode>("amount");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [visibleCount, setVisibleCount] = React.useState(CUSTOMER_PAGE_SIZE);

  const setSummary = React.useCallback(
    (updater: React.SetStateAction<CustomerListResponse>) => {
      setSummaryState((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        writeCachedSummary(summaryCacheKey, next);
        return next;
      });
    },
    [summaryCacheKey]
  );

  // Modals & Overlays (mounted lazily on first open to cut initial bundle/hydration)
  const [keyboardOpen, setKeyboardOpen] = React.useState(false);
  const [photoOpen, setPhotoOpen] = React.useState(false);
  const [voiceStageOpen, setVoiceStageOpen] = React.useState(false);
  const [hasOpenedKeyboard, setHasOpenedKeyboard] = React.useState(false);
  const [hasOpenedPhoto, setHasOpenedPhoto] = React.useState(false);
  const [hasOpenedVoice, setHasOpenedVoice] = React.useState(false);
  const [islandExpanded, setIslandExpanded] = React.useState(false);

  React.useEffect(() => {
    if (keyboardOpen) setHasOpenedKeyboard(true);
  }, [keyboardOpen]);
  React.useEffect(() => {
    if (photoOpen) setHasOpenedPhoto(true);
  }, [photoOpen]);
  React.useEffect(() => {
    if (voiceStageOpen) setHasOpenedVoice(true);
  }, [voiceStageOpen]);

  // Voice + Agent state
  const sessionIdRef = React.useRef<string>(`sess-${Date.now()}`);
  const cooldownUntilRef = React.useRef<number>(0);
  const isThinkingRef = React.useRef(false);
  const [orbMode, setOrbMode] = React.useState<VoiceOrbMode>("idle");
  const [recordingStartedAt, setRecordingStartedAt] = React.useState<number | null>(null);
  const [streamStageLabel, setStreamStageLabel] = React.useState<string | null>(null);
  const [streamTranscript, setStreamTranscript] = React.useState<string | null>(null);
  const [lastResponse, setLastResponse] = React.useState<AgentResponse | null>(null);
  const [agentError, setAgentError] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);

  // MediaRecorder + Web Audio level refs
  const mediaRecorderRef = React.useRef<MediaRecorder | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const chunksRef = React.useRef<Blob[]>([]);
  const cancelledRef = React.useRef(false);
  const startingRecordingRef = React.useRef(false);
  const recordingCancelledBeforeReadyRef = React.useRef(false);
  const maxDurationTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioContextRef = React.useRef<AudioContext | null>(null);
  const analyserRafRef = React.useRef<number>(0);
  const audioLevelRef = React.useRef<number>(0);

  const showToast = React.useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const loadCustomers = React.useCallback(async () => {
    try {
      const res = await authedFetch("/api/customers");
      if (!res.ok) throw new Error("Failed to load ledger.");
      const data = (await res.json()) as CustomerListResponse;
      setSummary(data);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not load khata.");
    } finally {
      setLoading(false);
    }
  }, [authedFetch, setSummary, showToast]);

  React.useEffect(() => {
    void loadCustomers();
  }, [loadCustomers]);

  const cleanupAudioHardware = React.useCallback(() => {
    if (maxDurationTimerRef.current) {
      clearTimeout(maxDurationTimerRef.current);
      maxDurationTimerRef.current = null;
    }
    if (analyserRafRef.current) {
      cancelAnimationFrame(analyserRafRef.current);
      analyserRafRef.current = 0;
    }
    audioLevelRef.current = 0;
    if (audioContextRef.current) {
      void audioContextRef.current.close().catch(() => undefined);
      audioContextRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    mediaRecorderRef.current = null;
  }, []);

  React.useEffect(() => {
    return () => cleanupAudioHardware();
  }, [cleanupAudioHardware]);

  const dispatchAgentPayload = React.useCallback(
    async (payload: { text?: string; audioBlob?: Blob; mimeType?: string }) => {
      if (isThinkingRef.current) return;

      const remainingSec = Math.ceil((cooldownUntilRef.current - Date.now()) / 1000);
      if (remainingSec > 0) {
        setAgentError(copy.rateLimited(remainingSec));
        setVoiceStageOpen(true);
        setOrbMode("idle");
        return;
      }

      isThinkingRef.current = true;
      setAgentError(null);
      setStreamStageLabel(null);
      setStreamTranscript(payload.text?.trim() || null);
      setOrbMode("thinking");
      setVoiceStageOpen(true);

      try {
        const form = new FormData();
        form.append("sessionId", sessionIdRef.current);
        form.append("language", language);
        if (payload.text) form.append("text", payload.text);
        if (payload.audioBlob) {
          const ext = (payload.mimeType || "audio/webm").includes("mp4") ? "m4a" : "webm";
          form.append("audio", payload.audioBlob, `voice.${ext}`);
        }

        const res = await authedFetch("/api/agent", {
          method: "POST",
          headers: { Accept: "text/event-stream, application/json" },
          body: form,
        });

        let data: (AgentResponse & { error?: string; retryAfterSec?: number }) | null = null;
        let appliedStreamDelta = false;
        const responseContentType = res.headers.get("content-type") || "";

        if (res.ok && responseContentType.includes("text/event-stream") && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";

          const processFrame = (rawFrame: string) => {
            const dataLines = rawFrame
              .split(/\r?\n/)
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trim());
            if (dataLines.length === 0) return;

            let ev: AgentStreamEvent;
            try {
              ev = JSON.parse(dataLines.join("\n")) as AgentStreamEvent;
            } catch {
              return;
            }

            if (ev.type === "stage") {
              setStreamStageLabel(ev.label);
            } else if (ev.type === "transcript") {
              setStreamTranscript(ev.transcript);
            } else if (ev.type === "action") {
              if (ev.affectedCustomer) {
                appliedStreamDelta = true;
                setSummary((prev) =>
                  applySummaryPatch(prev, [ev.affectedCustomer!], ev.summaryDelta)
                );
              }
            } else if (ev.type === "done") {
              data = ev.response;
            } else if (ev.type === "error") {
              if (typeof ev.retryAfterSec === "number" && ev.retryAfterSec > 0) {
                cooldownUntilRef.current =
                  Date.now() + Math.min(ev.retryAfterSec, 60) * 1000;
              }
              throw new Error(ev.error || "Munshi couldn't process that command.");
            }
          };

          while (true) {
            const { value, done } = await reader.read();
            if (value) {
              buffer += decoder.decode(value, { stream: !done });
              const frames = buffer.split(/\r?\n\r?\n/);
              buffer = frames.pop() ?? "";
              for (const frame of frames) {
                if (frame.trim()) processFrame(frame);
              }
            }
            if (done) {
              if (buffer.trim()) processFrame(buffer);
              break;
            }
          }

          if (!data) {
            throw new Error("Munshi stream ended before completing.");
          }
        } else {
          data = (await res.json()) as AgentResponse & {
            error?: string;
            retryAfterSec?: number;
          };
          if (res.status === 429) {
            const retryHeader = Number(res.headers.get("Retry-After"));
            const retrySec =
              Number.isFinite(retryHeader) && retryHeader > 0
                ? retryHeader
                : typeof data.retryAfterSec === "number" && data.retryAfterSec > 0
                  ? data.retryAfterSec
                  : 30;
            cooldownUntilRef.current = Date.now() + Math.min(retrySec, 60) * 1000;
            throw new Error(data.error || copy.rateLimited(Math.ceil(retrySec)));
          }
          if (!res.ok) {
            throw new Error(data.error || "Munshi couldn't process that command.");
          }
        }

        const resolvedData: AgentResponse = data;
        setStreamStageLabel(null);
        setStreamTranscript(null);
        setLastResponse(resolvedData);
        setOrbMode("idle");
        if (resolvedData.reply) {
          speakText(resolvedData.reply);
        }

        if (!appliedStreamDelta) {
          const hasMutatingAction = (resolvedData.actions ?? []).some(
            (a) =>
              a.tool === "add_credit" ||
              a.tool === "record_payment" ||
              a.tool === "create_customer" ||
              a.tool === "undo_last"
          );
          if (resolvedData.affectedCustomers && resolvedData.affectedCustomers.length > 0) {
            setSummary((prev) =>
              applySummaryPatch(prev, resolvedData.affectedCustomers, resolvedData.summaryDelta)
            );
          } else if (hasMutatingAction) {
            await loadCustomers();
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Agent request failed.";
        setStreamStageLabel(null);
        setStreamTranscript(null);
        setAgentError(msg);
        setOrbMode("idle");
      } finally {
        isThinkingRef.current = false;
      }
    },
    [authedFetch, copy, language, loadCustomers, setSummary, speakText]
  );

  const stopAndSendRecording = React.useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== "inactive") {
      cancelledRef.current = false;
      rec.stop();
    } else if (startingRecordingRef.current) {
      // User released hold before getUserMedia resolved; abort cleanly on resolution
      recordingCancelledBeforeReadyRef.current = true;
      cancelledRef.current = true;
    }
  }, []);

  const startVoiceRecording = React.useCallback(async () => {
    stopSpeaking();
    setAgentError(null);
    cancelledRef.current = false;
    recordingCancelledBeforeReadyRef.current = false;
    startingRecordingRef.current = true;
    setVoiceStageOpen(true);

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      startingRecordingRef.current = false;
      setAgentError("Microphone is not supported in this browser. Try Keyboard mode.");
      setOrbMode("idle");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          noiseSuppression: true,
          echoCancellation: true,
        },
      });
      startingRecordingRef.current = false;

      if (recordingCancelledBeforeReadyRef.current || cancelledRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        cleanupAudioHardware();
        setRecordingStartedAt(null);
        setOrbMode("idle");
        return;
      }

      streamRef.current = stream;

      // Live Web Audio amplitude feed for 60fps VoiceOrb response
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        audioContextRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        const sample = () => {
          analyser.getByteTimeDomainData(buf);
          let sumSq = 0;
          for (let i = 0; i < buf.length; i++) {
            const v = (buf[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / buf.length);
          audioLevelRef.current = Math.min(1, rms * 4.5);
          analyserRafRef.current = requestAnimationFrame(sample);
        };
        analyserRafRef.current = requestAnimationFrame(sample);
      } catch {
        // Fallback: VoiceOrb still animates gracefully without AnalyserNode
      }

      const preferredTypes = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/ogg;codecs=opus",
        "audio/mp4",
      ];
      const mimeType =
        preferredTypes.find((t) => MediaRecorder.isTypeSupported?.(t)) || "";

      const recorderOptions: MediaRecorderOptions = { audioBitsPerSecond: VOICE_AUDIO_BPS };
      if (mimeType) recorderOptions.mimeType = mimeType;
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, recorderOptions);
      } catch {
        recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      }

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const wasCancelled = cancelledRef.current;
        const recordedMime = recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: recordedMime });
        cleanupAudioHardware();
        setRecordingStartedAt(null);

        if (wasCancelled || blob.size < 400) {
          setOrbMode("idle");
          return;
        }
        void dispatchAgentPayload({ audioBlob: blob, mimeType: recordedMime });
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setOrbMode("listening");
      setRecordingStartedAt(Date.now());
      maxDurationTimerRef.current = setTimeout(() => {
        stopAndSendRecording();
      }, MAX_RECORDING_SECONDS * 1000);
    } catch {
      startingRecordingRef.current = false;
      cleanupAudioHardware();
      setRecordingStartedAt(null);
      setOrbMode("idle");
      setAgentError(
        language === "urdu"
          ? "مائیکروفون کی اجازت نہیں ملی۔ برائے مہربانی کی بورڈ استعمال کریں۔"
          : "Mic permission denied. Please allow microphone access or use Keyboard mode."
      );
    }
  }, [cleanupAudioHardware, dispatchAgentPayload, language, stopAndSendRecording, stopSpeaking]);

  const cancelRecording = React.useCallback(() => {
    cancelledRef.current = true;
    if (startingRecordingRef.current) {
      recordingCancelledBeforeReadyRef.current = true;
    }
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== "inactive") {
      rec.stop();
    } else {
      cleanupAudioHardware();
      setRecordingStartedAt(null);
      setOrbMode("idle");
    }
  }, [cleanupAudioHardware]);

  const handleTextCommand = React.useCallback(
    (text: string) => {
      setKeyboardOpen(false);
      void dispatchAgentPayload({ text });
    },
    [dispatchAgentPayload]
  );

  const handleUndoLast = React.useCallback(async () => {
    if (isThinkingRef.current) return;
    isThinkingRef.current = true;
    setAgentError(null);
    setOrbMode("thinking");
    try {
      const res = await authedFetch("/api/transactions/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language }),
      });
      const data = (await res.json()) as UndoTransactionResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Could not undo last transaction.");
      }

      const replyText =
        language === "urdu" ? data.replyUrdu || data.reply : data.replyRoman || data.reply;

      if (data.customer) {
        setSummary((prev) => applySummaryPatch(prev, [data.customer!], data.summaryDelta));
      } else if (data.undone) {
        await loadCustomers();
      }

      setLastResponse({
        sessionId: sessionIdRef.current,
        reply: replyText,
        replyUrdu: data.replyUrdu,
        replyRoman: data.replyRoman,
        actions: data.action ? [data.action] : [],
      });
      if (replyText) {
        speakText(replyText);
      }
      showToast(replyText);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Undo failed.";
      setAgentError(msg);
      showToast(msg);
    } finally {
      isThinkingRef.current = false;
      setOrbMode("idle");
    }
  }, [authedFetch, language, loadCustomers, setSummary, showToast, speakText]);

  const handleSeedDemo = async () => {
    setSeeding(true);
    try {
      const res = await authedFetch("/api/demo/seed", { method: "POST" });
      const data = (await res.json()) as CustomerListResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not seed demo data.");
      setSummary(data);
      if (data.customers.length > 0) setExpandedId(data.customers[0].id);
      showToast(
        language === "urdu"
          ? "ڈیمو دکان لوڈ ہو گئی (2 احمد شامل ہیں)"
          : "Demo Dukaan loaded (includes 2 Ahmeds for ambiguity test!)"
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Demo seed failed.");
    } finally {
      setSeeding(false);
    }
  };

  const handleSpeakTotal = () => {
    const msg =
      language === "urdu"
        ? `کل باقی ${summary.totalBaqi.toLocaleString("en-PK")} روپے ہیں، ${summary.owedCount} گاہکوں سے پیسے لینے ہیں۔`
        : `Kul baqi ${summary.totalBaqi.toLocaleString("en-PK")} rupay hain, ${summary.owedCount} gahakon se paise lene hain.`;
    speakText(msg);
  };

  const deferredSearchQuery = React.useDeferredValue(searchQuery);

  React.useEffect(() => {
    setVisibleCount(CUSTOMER_PAGE_SIZE);
  }, [sortMode, deferredSearchQuery]);

  // Filtered & sorted customers
  const visibleCustomers = React.useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    let list = summary.customers.filter((c) => {
      if (sortMode !== "all" && c.balance <= 0) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.aliases.some((a) => a.toLowerCase().includes(q)) ||
        (c.lastItem?.toLowerCase().includes(q) ?? false)
      );
    });
    if (sortMode === "oldest") {
      list = [...list].sort((a, b) => a.lastActivityAt.localeCompare(b.lastActivityAt));
    } else {
      list = [...list].sort((a, b) => b.balance - a.balance);
    }
    return list;
  }, [summary.customers, sortMode, deferredSearchQuery]);

  const pagedCustomers = React.useMemo(
    () => visibleCustomers.slice(0, visibleCount),
    [visibleCustomers, visibleCount]
  );

  const handleToggleCustomer = React.useCallback((id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  }, []);

  // Ratio bar proportions for Bento Hero
  const ratioTotal = Math.max(1, summary.todayVasooli + summary.totalBaqi);
  const vasooliPct = Math.min(82, Math.max(12, Math.round((summary.todayVasooli / ratioTotal) * 100)));

  // Top Dynamic Island status on Home
  const recentActions = lastResponse?.actions ?? [];
  const hasUndoableAction = recentActions.some(
    (a) => a.tool === "add_credit" || a.tool === "record_payment"
  );
  const homeIslandState: IslandState =
    orbMode === "thinking"
      ? "processing"
      : lastResponse
        ? islandExpanded
          ? "expanded"
          : "complete"
        : "idle";

  return (
    <div className="relative min-h-dvh overflow-x-hidden pb-32">
      {/* Subtle Ambient Top Aura (pre-faded radial gradient, zero GPU blur filter) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -top-24 left-1/2 h-[280px] w-[440px] -translate-x-1/2 rounded-full opacity-80"
        style={{
          background:
            "radial-gradient(ellipse at center, rgba(16,185,129,0.22) 0%, rgba(6,182,212,0.08) 42%, transparent 72%)",
        }}
      />

      <div className="relative z-10 mx-auto w-full max-w-md space-y-4 px-4 pt-3">
        {/* TOP MORPHING DYNAMIC ISLAND (#47262) */}
        <MorphingDynamicIsland
          state={homeIslandState}
          title={
            orbMode === "thinking"
              ? copy.thinking
              : lastResponse
                ? recentActions.length > 0
                  ? copy.actionsRecorded(recentActions.length)
                  : copy.appName
                : copy.idleIslandTitle
          }
          subtitle={lastResponse?.transcript || lastResponse?.reply}
          actionLabel={hasUndoableAction ? copy.undo : undefined}
          onAction={hasUndoableAction ? handleUndoLast : undefined}
          onToggleExpand={
            lastResponse ? () => setIslandExpanded((v) => !v) : undefined
          }
          expandedContent={
            lastResponse ? (
              <div className="space-y-2">
                <p className="text-xs leading-relaxed text-slate-200">{lastResponse.reply}</p>
                {recentActions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {recentActions.map((a, idx) => (
                      <span
                        key={`${a.tool}-${idx}`}
                        className={`ltr-nums rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                          a.type === "payment"
                            ? "border-emerald-400/35 bg-emerald-500/20 text-emerald-200"
                            : a.type === "credit"
                              ? "border-rose-400/35 bg-rose-500/20 text-rose-200"
                              : "border-white/15 bg-white/10 text-slate-200"
                        }`}
                      >
                        {a.summary}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ) : undefined
          }
        />

        {/* SHOP HEADER & CONTROLS */}
        <header className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <BrandMark size={24} className="shrink-0 text-primary" />
            <h1 className="urdu-heading truncate text-base font-bold tracking-tight text-foreground">
              {copy.appName} · {summary.shopName}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-1.5" dir="ltr">
            <div className="flex items-center rounded-full border border-border bg-card p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setLanguage("roman")}
                className={`rounded-full px-2.5 py-1 transition ${
                  language === "roman"
                    ? "bg-emerald-500 font-semibold text-emerald-950"
                    : "text-muted-foreground"
                }`}
              >
                Roman
              </button>
              <button
                type="button"
                onClick={() => setLanguage("urdu")}
                className={`rounded-full px-2.5 py-1 transition ${
                  language === "urdu"
                    ? "bg-emerald-500 font-semibold text-emerald-950"
                    : "text-muted-foreground"
                }`}
              >
                اردو
              </button>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle Light/Dark theme"
              className="grid size-9 place-items-center rounded-full border border-border bg-card text-foreground transition hover:border-emerald-500/50"
            >
              {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </button>

            <button
              type="button"
              onClick={() => void signOut()}
              aria-label={copy.signOut}
              title={copy.signOut}
              className="grid size-9 place-items-center rounded-full border border-border bg-card text-muted-foreground transition hover:border-rose-500/45 hover:text-rose-400"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </header>

        {/* ASYMMETRIC 62/38 BENTO METRICS GRID (Concept C) */}
        <section className="grid grid-cols-12 gap-2.5">
          {/* Left Hero Bento: Kul Baqi */}
          <div className="bento-hero col-span-7 flex flex-col justify-between rounded-3xl border border-border p-4 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">{copy.kulBaqi}</span>
              <button
                type="button"
                onClick={() => setHideBalance((v) => !v)}
                aria-label="Toggle balance privacy"
                className="grid size-8 place-items-center rounded-full text-muted-foreground transition hover:bg-secondary hover:text-foreground"
              >
                {hideBalance ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>

            <div className="my-2">
              <NumberTicker
                value={summary.totalBaqi}
                masked={hideBalance}
                className="text-[28px] font-extrabold leading-none tracking-tight text-foreground"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                <div
                  className="h-full bg-emerald-400 transition-all duration-500"
                  style={{ width: `${vasooliPct}%` }}
                />
                <div
                  className="h-full bg-rose-400 transition-all duration-500"
                  style={{ width: `${100 - vasooliPct}%` }}
                />
              </div>
              <p className="text-xs text-muted-foreground">{copy.gahakBaqi(summary.owedCount)}</p>
            </div>
          </div>

          {/* Right Insight Bento: Aaj Vasooli + Audio Readout */}
          <div className="col-span-5 flex flex-col justify-between rounded-3xl border border-border bg-card p-3.5 shadow-sm">
            <div>
              <p className="text-xs font-medium text-muted-foreground">{copy.aajVasooli}</p>
              <p className="ltr-nums mt-0.5 text-base font-extrabold text-[var(--wapas)]">
                {hideBalance ? "Rs •••" : `+${formatPKR(summary.todayVasooli)}`}
              </p>
            </div>

            <svg viewBox="0 0 110 32" className="my-1.5 h-8 w-full overflow-visible" aria-hidden="true">
              <defs>
                <linearGradient id="vasooliWave" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#10B981" />
                  <stop offset="100%" stopColor="#34D399" />
                </linearGradient>
              </defs>
              <path
                d="M2 26 C18 24, 24 14, 36 18 C48 22, 56 9, 70 13 C84 16, 94 5, 108 3"
                fill="none"
                stroke="url(#vasooliWave)"
                strokeWidth="2.6"
                strokeLinecap="round"
              />
              <circle cx="108" cy="3" r="3" fill="#34D399" />
            </svg>

            <button
              type="button"
              onClick={handleSpeakTotal}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-2xl border border-border bg-secondary text-xs font-semibold text-foreground transition hover:border-emerald-500/50"
            >
              <Volume2 className="size-3.5 text-emerald-400" />
              <span>{copy.sunen}</span>
            </button>
          </div>
        </section>

        {/* SORT CHIPS & SEARCH */}
        {summary.customers.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex items-center gap-2">
              {(
                [
                  { id: "amount", label: copy.sortHighest },
                  { id: "oldest", label: copy.sortOldest },
                  { id: "all", label: copy.sortAll },
                ] as Array<{ id: SortMode; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSortMode(tab.id)}
                  className={`h-9 rounded-full border px-3.5 text-xs font-semibold transition ${
                    sortMode === tab.id
                      ? "border-emerald-500 bg-emerald-500 text-emerald-950"
                      : "border-border bg-card text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 start-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={copy.searchPlaceholder}
                className="h-11 w-full rounded-2xl border border-border bg-card ps-10 pe-4 text-sm text-foreground placeholder:text-muted-foreground focus:border-emerald-500/60 focus:outline-none"
              />
            </div>
          </section>
        )}

        {/* CUSTOMER LIST OR DEMO-READY EMPTY STATE */}
        <section className="space-y-2.5">
          {loading ? (
            <div className="space-y-2.5">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-[74px] animate-pulse rounded-2xl border border-border bg-card/60"
                />
              ))}
            </div>
          ) : summary.customers.length === 0 ? (
            <div className="bento-hero space-y-4 rounded-3xl border border-border p-6 text-center">
              <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-emerald-500/15 text-emerald-400">
                <Sparkles className="size-6" />
              </div>
              <div className="space-y-1">
                <h2 className="urdu-heading text-base font-bold text-foreground">
                  {copy.emptyTitle}
                </h2>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {copy.emptyHint}
                </p>
              </div>
              <button
                type="button"
                disabled={seeding}
                onClick={handleSeedDemo}
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-5 text-sm font-bold text-emerald-950 shadow-[0_0_24px_-4px_rgba(16,185,129,0.5)] transition hover:bg-emerald-400 disabled:opacity-60"
              >
                <Sparkles className="size-4" />
                <span>{seeding ? copy.loadingDemo : copy.loadDemoDukaan}</span>
              </button>
            </div>
          ) : (
            <>
              {pagedCustomers.map((c) => (
                <CustomerRow
                  key={c.id}
                  customer={c}
                  isExpanded={expandedId === c.id}
                  hideBalance={hideBalance}
                  language={language}
                  shopName={summary.shopName}
                  clearedLabel={copy.cleared}
                  whatsappReminderLabel={copy.whatsappReminder}
                  hisaabDekheinLabel={copy.hisaabDekhein}
                  onToggle={handleToggleCustomer}
                />
              ))}
              {visibleCustomers.length > visibleCount && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((n) => n + CUSTOMER_PAGE_SIZE)}
                  className="flex h-11 w-full items-center justify-center rounded-2xl border border-border bg-card text-xs font-semibold text-muted-foreground transition hover:border-emerald-500/50 hover:text-foreground"
                >
                  {language === "urdu"
                    ? `مزید دکھائیں (${visibleCustomers.length - visibleCount})`
                    : `Show more (${visibleCustomers.length - visibleCount})`}
                </button>
              )}
            </>
          )}
        </section>
      </div>

      {/* FLOATING MORPHIC-GLASS CAPSULE DOCK (Concept C + Voice Orb #47299) */}
      <nav
        aria-label="Voice and input actions"
        className="fixed right-0 bottom-4 left-0 z-30 mx-auto w-full max-w-md px-4"
        dir="ltr"
      >
        <div className="flex items-center justify-between rounded-[30px] border border-border bg-card/95 px-5 py-2.5 shadow-[0_18px_50px_rgba(0,0,0,0.45)] md:backdrop-blur-xl">
          <button
            type="button"
            onClick={() => setKeyboardOpen(true)}
            aria-label="Type command"
            className="grid size-[52px] place-items-center rounded-2xl border border-border bg-secondary text-foreground transition hover:border-emerald-500/50 active:scale-95"
          >
            <Keyboard className="size-5" />
          </button>

          {/* Giant Hybrid Hold-to-Talk + Tap-to-Toggle Voice Orb */}
          <div className="-my-5">
            <VoiceOrb
              mode={orbMode === "thinking" ? "thinking" : "idle"}
              paused={voiceStageOpen}
              audioLevelRef={audioLevelRef}
              variant="dock"
              showWaveform={false}
              ariaLabel={copy.micHint}
              onTap={() => void startVoiceRecording()}
              onHoldStart={() => void startVoiceRecording()}
              onHoldEnd={() => stopAndSendRecording()}
            />
          </div>

          <button
            type="button"
            onClick={() => setPhotoOpen(true)}
            aria-label={copy.photoImportTitle}
            className="grid size-[52px] place-items-center rounded-2xl border border-border bg-secondary text-foreground transition hover:border-emerald-500/50 active:scale-95"
          >
            <Camera className="size-5" />
          </button>
        </div>
      </nav>

      {/* TOAST FEEDBACK */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="fixed bottom-24 left-1/2 z-40 -translate-x-1/2 rounded-full border border-emerald-500/40 bg-[var(--island-bg)] px-4 py-2 text-xs font-medium text-[var(--island-fg)] shadow-xl"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>

      {/* FULL-STAGE VOICE ORB OVERLAY (Concept A, lazy-loaded on first open) */}
      {(voiceStageOpen || hasOpenedVoice) && (
        <VoiceStageOverlay
          open={voiceStageOpen}
          orbMode={orbMode}
          audioLevelRef={audioLevelRef}
          recordingStartedAt={recordingStartedAt}
          streamStageLabel={streamStageLabel}
          streamTranscript={streamTranscript}
          response={lastResponse}
          error={agentError}
          onClose={() => {
            setVoiceStageOpen(false);
            if (orbMode !== "thinking") setOrbMode("idle");
          }}
          onStopAndSend={stopAndSendRecording}
          onCancelRecording={cancelRecording}
          onStartNewRecording={() => void startVoiceRecording()}
          onQuickFollowUp={(txt) => void dispatchAgentPayload({ text: txt })}
          onUndo={handleUndoLast}
        />
      )}

      {/* KEYBOARD FALLBACK DRAWER (lazy-loaded on first open) */}
      {(keyboardOpen || hasOpenedKeyboard) && (
        <KeyboardDrawer
          open={keyboardOpen}
          busy={orbMode === "thinking"}
          onClose={() => setKeyboardOpen(false)}
          onSubmit={handleTextCommand}
        />
      )}

      {/* PAPER KHATA PHOTO DIGITIZER (lazy-loaded on first open) */}
      {(photoOpen || hasOpenedPhoto) && (
        <PhotoImportModal
          open={photoOpen}
          onClose={() => setPhotoOpen(false)}
          onImported={(updated, count) => {
            setSummary(updated);
            showToast(
              language === "urdu"
                ? `${count} اندراج کھاتے میں محفوظ ہو گئے`
                : `Saved ${count} entries from register photo!`
            );
          }}
        />
      )}
    </div>
  );
}
