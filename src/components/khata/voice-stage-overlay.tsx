"use client";

import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  MessageCircle,
  Mic,
  RotateCcw,
  UserPlus,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useAppPreferences, useSpeech } from "@/components/providers/app-preferences-provider";
import { MorphingDynamicIsland, type IslandState } from "@/components/ui/morphing-dynamic-island";
import { VoiceOrb, type VoiceOrbMode } from "@/components/ui/voice-orb";
import type { AgentResponse } from "@/lib/types";
import { formatPKR } from "@/lib/utils";

interface VoiceStageOverlayProps {
  open: boolean;
  orbMode: VoiceOrbMode;
  audioLevelRef: React.MutableRefObject<number>;
  recordingStartedAt?: number | null;
  recordingSeconds?: number;
  streamStageLabel?: string | null;
  streamTranscript?: string | null;
  response: AgentResponse | null;
  error: string | null;
  onClose: () => void;
  onStopAndSend: () => void;
  onCancelRecording: () => void;
  onStartNewRecording: () => void;
  onQuickFollowUp: (text: string) => void;
  onUndo: () => void;
}

function formatElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(safe / 60)).padStart(2, "0");
  const ss = String(safe % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

const RecordingTimer = React.memo(function RecordingTimer({
  startedAt,
  fallbackSeconds,
  suffix,
}: {
  startedAt: number | null;
  fallbackSeconds?: number;
  suffix: string;
}) {
  const computeSeconds = React.useCallback(() => {
    if (typeof startedAt === "number") {
      return Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    }
    return fallbackSeconds ?? 0;
  }, [startedAt, fallbackSeconds]);

  const [elapsed, setElapsed] = React.useState<number>(computeSeconds);

  React.useEffect(() => {
    setElapsed(computeSeconds());
    if (typeof startedAt !== "number") return;
    const id = setInterval(() => {
      setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => clearInterval(id);
  }, [startedAt, computeSeconds]);

  return (
    <p className="ltr-nums mt-0.5 text-xs text-muted-foreground">
      {formatElapsed(elapsed)} · {suffix}
    </p>
  );
});

export function VoiceStageOverlay({
  open,
  orbMode,
  audioLevelRef,
  recordingStartedAt = null,
  recordingSeconds,
  streamStageLabel = null,
  streamTranscript = null,
  response,
  error,
  onClose,
  onStopAndSend,
  onCancelRecording,
  onStartNewRecording,
  onQuickFollowUp,
  onUndo,
}: VoiceStageOverlayProps) {
  const { copy } = useAppPreferences();
  const { isSpeaking, speakText, stopSpeaking } = useSpeech();
  const [islandExpanded, setIslandExpanded] = React.useState(false);

  React.useEffect(() => {
    if (!open) setIslandExpanded(false);
  }, [open]);

  const actions = response?.actions ?? [];
  const writeActions = actions.filter(
    (a) => a.tool === "add_credit" || a.tool === "record_payment" || a.tool === "undo_last"
  );
  const canUndo = actions.some((a) => a.tool === "add_credit" || a.tool === "record_payment");

  const islandState: IslandState =
    orbMode === "listening" || orbMode === "thinking"
      ? "processing"
      : response
        ? islandExpanded
          ? "expanded"
          : "complete"
        : "idle";

  const islandTitle =
    orbMode === "listening"
      ? copy.listening
      : orbMode === "thinking"
        ? copy.thinking
        : writeActions.length > 0
          ? copy.actionsRecorded(writeActions.length)
          : copy.appName;

  const islandSubtitle =
    orbMode === "listening"
      ? copy.tapToStop
      : orbMode === "thinking"
        ? streamStageLabel || "Vertex AI · Gemini"
        : response?.transcript || response?.reply;

  const stageLabel =
    orbMode === "listening"
      ? copy.listening
      : orbMode === "thinking"
        ? streamStageLabel || copy.thinking
        : isSpeaking || orbMode === "speaking"
          ? copy.speaking
          : copy.micHint;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-background/95 backdrop-blur-2xl"
        >
          {/* Ambient Emerald-Cyan Aurora behind Full-Stage Orb */}
          <div
            aria-hidden="true"
            className="orb-ambient pointer-events-none absolute top-14 left-1/2 h-[380px] w-[380px] -translate-x-1/2 rounded-full blur-3xl"
          />

          <div className="relative z-10 mx-auto flex h-full w-full max-w-md flex-col justify-between px-4 py-4">
            {/* Top Bar + Dynamic Island */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    stopSpeaking();
                    if (orbMode === "listening") onCancelRecording();
                    onClose();
                  }}
                  aria-label="Close voice stage"
                  className="inline-flex h-10 items-center gap-1.5 rounded-full border border-border bg-card/90 px-3.5 text-xs font-medium text-foreground transition hover:border-emerald-500/45"
                >
                  <X className="size-4" />
                  <span>{copy.cancel}</span>
                </button>

                {response?.reply && (
                  <button
                    type="button"
                    onClick={() =>
                      isSpeaking ? stopSpeaking() : speakText(response.reply)
                    }
                    className="inline-flex h-10 items-center gap-1.5 rounded-full border border-border bg-card/90 px-3.5 text-xs font-medium text-foreground transition hover:border-emerald-500/45"
                  >
                    {isSpeaking ? (
                      <>
                        <VolumeX className="size-4 text-rose-400" />
                        <span>{copy.stopAudio}</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="size-4 text-emerald-400" />
                        <span>{copy.dubaraSunen}</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              <MorphingDynamicIsland
                state={islandState}
                title={islandTitle}
                subtitle={islandSubtitle}
                actionLabel={canUndo ? copy.undo : undefined}
                onAction={canUndo ? onUndo : undefined}
                onToggleExpand={
                  actions.length > 0 ? () => setIslandExpanded((v) => !v) : undefined
                }
                expandedContent={
                  actions.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {actions.map((a, idx) => (
                        <span
                          key={`${a.tool}-${idx}`}
                          className={`rounded-full border px-2.5 py-1 text-xs font-medium ${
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
                  ) : undefined
                }
              />
            </div>

            {/* CENTERPIECE — Concept A Full-Stage Living Voice Orb */}
            <div className="my-auto flex flex-col items-center py-2">
              <VoiceOrb
                mode={isSpeaking ? "speaking" : orbMode}
                audioLevelRef={audioLevelRef}
                variant="stage"
                label={stageLabel}
                onTap={() => {
                  if (orbMode === "listening") {
                    onStopAndSend();
                  } else if (orbMode !== "thinking") {
                    stopSpeaking();
                    onStartNewRecording();
                  }
                }}
              />

              {orbMode === "listening" && (
                <RecordingTimer
                  startedAt={recordingStartedAt}
                  fallbackSeconds={recordingSeconds}
                  suffix={copy.tapToStop}
                />
              )}

              {orbMode === "listening" && (
                <div className="mt-4 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={onCancelRecording}
                    className="h-11 rounded-full border border-border bg-card px-5 text-xs font-semibold text-muted-foreground hover:text-foreground"
                  >
                    {copy.cancel}
                  </button>
                  <button
                    type="button"
                    onClick={onStopAndSend}
                    className="h-11 rounded-full bg-emerald-500 px-6 text-xs font-bold text-emerald-950 shadow-lg shadow-emerald-500/30 hover:bg-emerald-400"
                  >
                    {copy.send}
                  </button>
                </div>
              )}
            </div>

            {/* BOTTOM — Frosted Obsidian Reply, Multi-Action Chips, Disambiguation & Undo */}
            <motion.div
              layout
              className="max-h-[46dvh] space-y-3 overflow-y-auto rounded-3xl border border-emerald-500/35 bg-card/95 p-4 shadow-[0_-12px_40px_rgba(16,185,129,0.12)]"
            >
              {error && (
                <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-400">
                  {error}
                </div>
              )}

              {response ? (
                <>
                  {response.transcript && (
                    <div className="inline-flex max-w-full items-center gap-2 rounded-xl border border-border bg-secondary px-3 py-1.5 text-xs text-muted-foreground">
                      <Mic className="size-3.5 shrink-0 text-emerald-400" />
                      <span className="truncate">&ldquo;{response.transcript}&rdquo;</span>
                    </div>
                  )}

                  <p className="text-[15px] font-medium leading-relaxed text-foreground">
                    {response.reply}
                  </p>

                  {/* Action Chips */}
                  {actions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {actions.map((a, idx) => (
                        <span
                          key={`${a.tool}-${idx}`}
                          className={`ltr-nums rounded-full border px-3 py-1 text-xs font-semibold ${
                            a.type === "payment"
                              ? "border-emerald-500/40 bg-[var(--wapas-soft)] text-[var(--wapas)]"
                              : a.type === "credit"
                                ? "border-rose-500/40 bg-[var(--udhaar-soft)] text-[var(--udhaar)]"
                                : "border-border bg-secondary text-foreground"
                          }`}
                        >
                          {a.summary}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* One-Tap Disambiguation Choices (e.g. 2 Ahmeds!) */}
                  {response.disambiguation && response.disambiguation.length > 0 && (
                    <div className="space-y-2 pt-1">
                      {response.disambiguation.map((opt) => (
                        <button
                          key={opt.customerId}
                          type="button"
                          onClick={() => onQuickFollowUp(opt.promptReply)}
                          className="flex w-full items-center justify-between rounded-2xl border border-border bg-secondary/80 px-4 py-3 text-start transition hover:border-emerald-500/60"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold text-foreground">
                              {opt.name}
                            </div>
                            {opt.lastItem && (
                              <div className="truncate text-xs text-muted-foreground">
                                {opt.lastItem}
                              </div>
                            )}
                          </div>
                          <span className="ltr-nums shrink-0 text-sm font-bold text-[var(--udhaar)]">
                            {formatPKR(opt.balance)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* One-Tap Create New Customer Confirmation */}
                  {response.createCustomerSuggestion && (
                    <button
                      type="button"
                      onClick={() =>
                        onQuickFollowUp(response.createCustomerSuggestion!.promptReply)
                      }
                      className="flex w-full items-center justify-center gap-2 rounded-2xl border border-emerald-500/45 bg-[var(--wapas-soft)] px-4 py-3 text-xs font-bold text-[var(--wapas)] transition hover:bg-emerald-500/20"
                    >
                      <UserPlus className="size-4" />
                      <span>+ {response.createCustomerSuggestion.name}</span>
                    </button>
                  )}

                  {/* Direct WhatsApp Reminder Card (when triggered by voice) */}
                  {response.reminder && (
                    <div className="space-y-2 rounded-2xl border border-emerald-500/40 bg-[var(--wapas-soft)] p-3">
                      <p className="text-xs leading-relaxed text-foreground">
                        {response.reminder.messageUrdu}
                      </p>
                      <a
                        href={response.reminder.waLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 text-xs font-bold text-emerald-950 transition hover:bg-emerald-400"
                      >
                        <MessageCircle className="size-4" />
                        <span>{copy.sendOnWhatsapp}</span>
                        <ArrowRight className="size-4" />
                      </a>
                    </div>
                  )}

                  {/* Link to touched customer if single customer updated */}
                  {actions.length > 0 && actions[0].customerId && (
                    <div className="flex flex-wrap gap-2">
                      <Link
                        href={`/customers/${actions[0].customerId}`}
                        onClick={onClose}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-foreground hover:border-emerald-500/50"
                      >
                        <span>{actions[0].customerName || copy.hisaabDekhein}</span>
                        <ArrowRight className="size-3.5" />
                      </Link>
                    </div>
                  )}

                  {/* Footer Actions: Undo + Aur Bolen + Theek Hai */}
                  <div className="flex items-center gap-2 pt-1">
                    {canUndo && (
                      <button
                        type="button"
                        onClick={onUndo}
                        className="inline-flex h-12 items-center justify-center gap-1.5 rounded-2xl border border-rose-500/45 bg-[var(--udhaar-soft)] px-4 text-xs font-bold text-[var(--udhaar)] transition hover:bg-rose-500/20"
                      >
                        <RotateCcw className="size-4" />
                        <span>{copy.undo}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        stopSpeaking();
                        onStartNewRecording();
                      }}
                      className="inline-flex h-12 items-center justify-center gap-1.5 rounded-2xl border border-border bg-secondary px-4 text-xs font-semibold text-foreground transition hover:border-emerald-500/50"
                    >
                      <Mic className="size-4 text-emerald-400" />
                      <span>{copy.aurBolen}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        stopSpeaking();
                        onClose();
                      }}
                      className="h-12 flex-1 rounded-2xl bg-emerald-500 px-4 text-xs font-bold text-emerald-950 transition hover:bg-emerald-400"
                    >
                      {copy.theekHai}
                    </button>
                  </div>
                </>
              ) : (
                <div className="space-y-1 text-center">
                  {orbMode === "thinking" && streamTranscript && (
                    <p className="text-xs font-medium text-foreground">
                      &ldquo;{streamTranscript}&rdquo;
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {orbMode === "listening"
                      ? '"Ahmed ne 500 ka doodh udhaar liya" · "Ali ne 300 wapas diye"'
                      : streamStageLabel || copy.thinking}
                  </p>
                </div>
              )}
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
