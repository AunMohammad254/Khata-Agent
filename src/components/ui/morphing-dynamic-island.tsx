"use client";

import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronDown, Loader2, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

export type IslandState = "idle" | "processing" | "complete" | "expanded";

export interface MorphingDynamicIslandProps {
  state: IslandState;
  title: string;
  subtitle?: string;
  progress?: number;
  expandedContent?: React.ReactNode;
  onToggleExpand?: () => void;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}

const SHAPES: Record<IslandState, { maxWidth: number; height: number | "auto"; radius: number }> = {
  idle: { maxWidth: 280, height: 42, radius: 22 },
  processing: { maxWidth: 380, height: 66, radius: 28 },
  complete: { maxWidth: 420, height: 66, radius: 28 },
  expanded: { maxWidth: 440, height: "auto", radius: 26 },
};

const SURFACE =
  "shadow-[inset_0_1px_0_0_rgba(255,255,255,0.14),0_20px_48px_-14px_rgba(0,0,0,0.68),0_0_24px_-6px_rgba(16,185,129,0.22)]";

function ProgressBar({ progress, reduced }: { progress?: number; reduced: boolean }) {
  const known = typeof progress === "number";
  const value = known ? Math.min(100, Math.max(0, progress)) : 0;

  return (
    <div
      role="progressbar"
      aria-label="Progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={known ? Math.round(value) : undefined}
      className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/10"
    >
      {known ? (
        <motion.div
          className="h-full rounded-full bg-emerald-400"
          initial={false}
          animate={{ width: `${value}%` }}
          transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 140, damping: 24 }}
        />
      ) : (
        <motion.div
          className="absolute inset-y-0 w-2/5 rounded-full bg-emerald-400"
          initial={{ left: "-40%" }}
          animate={reduced ? { left: "30%" } : { left: ["-40%", "100%"] }}
          transition={reduced ? { duration: 0 } : { duration: 1.2, repeat: Infinity, ease: "easeInOut" }}
        />
      )}
    </div>
  );
}

function AiOrb({ reduced }: { reduced: boolean }) {
  return (
    <span className="relative grid size-9 shrink-0 place-items-center rounded-full bg-emerald-500/15 text-emerald-400">
      <motion.span
        aria-hidden="true"
        className="absolute inset-0"
        animate={reduced ? undefined : { rotate: 360 }}
        transition={{ duration: 1.4, repeat: Infinity, ease: "linear" }}
      >
        <Loader2 className="size-9 stroke-[1.5] opacity-75" />
      </motion.span>
      <motion.span
        aria-hidden="true"
        animate={reduced ? undefined : { scale: [1, 1.2, 1], opacity: [0.8, 1, 0.8] }}
        transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
      >
        <Sparkles className="size-4" />
      </motion.span>
    </span>
  );
}

function DoneBadge({ reduced }: { reduced: boolean }) {
  return (
    <motion.span
      initial={reduced ? false : { scale: 0.5, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: "spring", stiffness: 420, damping: 18 }}
      className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-500 text-emerald-950 shadow-md shadow-emerald-500/35"
    >
      <svg
        viewBox="0 0 24 24"
        className="size-4"
        fill="none"
        stroke="currentColor"
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <motion.path
          d="M5 12.5l4.5 4.5L19 7.5"
          initial={reduced ? false : { pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: reduced ? 0 : 0.35, delay: reduced ? 0 : 0.1, ease: "easeOut" }}
        />
      </svg>
    </motion.span>
  );
}

/**
 * Adapted from 21st.dev Morphing Dynamic Island Status & Action Pill (#47262 by themeocean).
 * Smooth Framer Motion spring pill for live Munshi status, multi-action badges, and instant Undo.
 */
export function MorphingDynamicIsland({
  state,
  title,
  subtitle,
  progress,
  expandedContent,
  onToggleExpand,
  actionLabel = "Undo",
  onAction,
  className,
}: MorphingDynamicIslandProps) {
  const reduced = !!useReducedMotion();
  const shape = SHAPES[state];
  const spring = reduced
    ? { duration: 0 }
    : { type: "spring" as const, stiffness: 260, damping: 28, mass: 0.9 };

  const swap = {
    initial: reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, filter: "blur(4px)" },
    animate: { opacity: 1, scale: 1, filter: "blur(0px)" },
    exit: reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, filter: "blur(4px)" },
    transition: { duration: reduced ? 0 : 0.2, ease: "easeOut" as const },
  };

  const canToggle = !!onToggleExpand && state !== "idle";

  const toggle = canToggle && (
    <button
      type="button"
      onClick={onToggleExpand}
      aria-expanded={state === "expanded"}
      aria-label={state === "expanded" ? "Collapse details" : "Expand details"}
      className="grid size-8 shrink-0 place-items-center rounded-full text-slate-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
    >
      <motion.span
        animate={{ rotate: state === "expanded" ? 180 : 0 }}
        transition={spring}
        className="grid place-items-center"
      >
        <ChevronDown className="size-4" aria-hidden="true" />
      </motion.span>
    </button>
  );

  return (
    <div className={cn("flex w-full justify-center", className)}>
      <p className="sr-only" role="status" aria-live="polite">
        {title}
        {subtitle ? `. ${subtitle}` : ""}
      </p>

      <motion.div
        initial={false}
        animate={{
          width: "100%",
          maxWidth: shape.maxWidth,
          height: shape.height,
          borderRadius: shape.radius,
        }}
        transition={spring}
        className={cn(
          "relative overflow-hidden border border-emerald-500/35 bg-[var(--island-bg)] text-[var(--island-fg)]",
          SURFACE
        )}
      >
        <AnimatePresence mode="popLayout" initial={false}>
          {state === "idle" && (
            <motion.div key="idle" {...swap} className="flex h-[42px] items-center justify-center gap-2.5 px-4">
              <span className="relative flex size-2.5 shrink-0">
                {!reduced && (
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400/70" />
                )}
                <span className="relative inline-flex size-2.5 rounded-full bg-emerald-400" />
              </span>
              <span className="truncate text-xs font-medium tracking-wide text-slate-200">{title}</span>
            </motion.div>
          )}

          {state === "processing" && (
            <motion.div key="processing" {...swap} className="flex h-[64px] items-center gap-3 pl-3 pr-2.5">
              <AiOrb reduced={reduced} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold leading-5 text-white">{title}</p>
                {subtitle && <p className="truncate text-[11px] leading-4 text-slate-400">{subtitle}</p>}
                <div className="mt-1.5">
                  <ProgressBar progress={progress} reduced={reduced} />
                </div>
              </div>
              {toggle}
            </motion.div>
          )}

          {state === "complete" && (
            <motion.div key="complete" {...swap} className="flex h-[64px] items-center gap-3 pl-3 pr-2.5">
              <DoneBadge reduced={reduced} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold leading-5 text-white">{title}</p>
                {subtitle && <p className="truncate text-[11px] leading-4 text-slate-300">{subtitle}</p>}
              </div>
              {onAction && (
                <button
                  type="button"
                  onClick={onAction}
                  className="h-8 shrink-0 rounded-full border border-white/15 bg-white/10 px-3 text-xs font-semibold text-white transition hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  {actionLabel}
                </button>
              )}
              {toggle}
            </motion.div>
          )}

          {state === "expanded" && (
            <motion.div key="expanded" {...swap} className="p-3.5">
              <div className="flex items-center gap-2.5">
                <DoneBadge reduced={reduced} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold leading-5 text-white">{title}</p>
                  {subtitle && <p className="truncate text-[11px] leading-4 text-slate-300">{subtitle}</p>}
                </div>
                {onAction && (
                  <button
                    type="button"
                    onClick={onAction}
                    className="h-8 shrink-0 rounded-full border border-rose-400/35 bg-rose-500/15 px-3 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
                  >
                    {actionLabel}
                  </button>
                )}
                {toggle}
              </div>

              {expandedContent && (
                <motion.div
                  initial={reduced ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: reduced ? 0 : 0.22, delay: reduced ? 0 : 0.05 }}
                  className="mt-2.5"
                >
                  {expandedContent}
                </motion.div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
