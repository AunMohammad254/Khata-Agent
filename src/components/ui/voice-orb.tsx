"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export type VoiceOrbMode = "idle" | "listening" | "thinking" | "speaking";

export interface VoiceOrbProps {
  mode: VoiceOrbMode;
  /** Optional ref providing real-time microphone RMS amplitude in 0..1 */
  audioLevelRef?: React.MutableRefObject<number>;
  /** "dock" = raised 74px floating capsule button; "stage" = full-stage centerpiece orb */
  variant?: "dock" | "stage";
  label?: string;
  hint?: string;
  ariaLabel?: string;
  showWaveform?: boolean;
  onTap?: () => void;
  onHoldStart?: () => void;
  onHoldEnd?: () => void;
  disabled?: boolean;
  paused?: boolean;
  className?: string;
}

const BARS = 24;
const HOLD_THRESHOLD_MS = 280;
const DOCK_CORE_BARS = [0.45, 0.85, 1, 0.72, 0.45];
const STAGE_CORE_BARS = [0.35, 0.65, 0.95, 0.58, 1, 0.78, 0.48, 0.82, 0.4];

function getHaloGradient(mode: VoiceOrbMode): string {
  if (mode === "thinking") {
    return "radial-gradient(circle, rgba(56,189,248,0.48) 0%, rgba(16,185,129,0.26) 44%, transparent 72%)";
  }
  if (mode === "listening") {
    return "radial-gradient(circle, rgba(34,211,238,0.52) 0%, rgba(16,185,129,0.28) 44%, transparent 72%)";
  }
  return "radial-gradient(circle, rgba(16,185,129,0.48) 0%, rgba(20,184,166,0.22) 45%, transparent 72%)";
}

/**
 * Adapted from 21st.dev Voice Orb (#47299 by sarmaasis / Caliper UI):
 * Runs requestAnimationFrame ONLY when active (non-idle, unpaused, visible,
 * and motion-enabled) and mutates target element transforms/opacity directly
 * via refs so idle state consumes 0 JS frames/sec and active frames avoid
 * subtree CSS variable invalidation.
 */
export function VoiceOrb({
  mode,
  audioLevelRef,
  variant = "stage",
  label,
  hint,
  ariaLabel,
  showWaveform = variant === "stage",
  onTap,
  onHoldStart,
  onHoldEnd,
  disabled = false,
  paused = false,
  className,
}: VoiceOrbProps) {
  const haloRef = React.useRef<HTMLSpanElement>(null);
  const outerRingRef = React.useRef<HTMLSpanElement>(null);
  const innerRingRef = React.useRef<HTMLSpanElement>(null);
  const coreRef = React.useRef<HTMLSpanElement>(null);
  const coreBarRefs = React.useRef<Array<HTMLSpanElement | null>>([]);
  const waveBarRefs = React.useRef<Array<HTMLSpanElement | null>>([]);
  const pressStartRef = React.useRef<number | null>(null);
  const holdTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const isHoldingRef = React.useRef(false);

  const isDock = variant === "dock";
  const coreBars = isDock ? DOCK_CORE_BARS : STAGE_CORE_BARS;

  React.useEffect(() => {
    const applyLevel = (lvl: number) => {
      if (haloRef.current) {
        haloRef.current.style.transform = `scale(${(0.85 + lvl * 0.45).toFixed(3)})`;
      }
      if (outerRingRef.current) {
        outerRingRef.current.style.transform = `scale(${(1 + lvl * 0.14).toFixed(3)})`;
        outerRingRef.current.style.opacity = (0.32 + lvl * 0.68).toFixed(3);
      }
      if (innerRingRef.current) {
        innerRingRef.current.style.transform = `scale(${(1 + lvl * 0.22).toFixed(3)})`;
      }
      if (coreRef.current) {
        coreRef.current.style.transform = `scale(${(1 + lvl * 0.14).toFixed(3)})`;
      }
      for (let i = 0; i < coreBars.length; i++) {
        const barEl = coreBarRefs.current[i];
        if (!barEl) continue;
        const base = coreBars[i];
        barEl.style.transform = `scaleY(${(base * 0.45 + lvl * base * 0.65).toFixed(3)})`;
      }
    };

    const applyStaticWaveform = (lvl: number, isIdle: boolean) => {
      if (!showWaveform) return;
      for (let i = 0; i < BARS; i++) {
        const barEl = waveBarRefs.current[i];
        if (!barEl) continue;
        const envelope = Math.sin((i / (BARS - 1)) * Math.PI);
        const barVal = isIdle ? 0.12 + envelope * 0.14 : 0.12 + lvl * (0.45 + envelope * 0.55);
        barEl.style.transform = `scaleY(${barVal.toFixed(3)})`;
      }
    };

    const reduce =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const restLevel = mode === "idle" ? 0.08 : 0.38;

    // Zero JS rAF work when idle, paused, or prefers-reduced-motion is active.
    if (mode === "idle" || paused || reduce) {
      applyLevel(mode === "idle" ? 0.08 : restLevel);
      applyStaticWaveform(restLevel, mode === "idle");
      return;
    }

    let raf = 0;
    let level = 0.12;
    let start = performance.now();

    const loop = (now: number) => {
      if (typeof document !== "undefined" && document.hidden) {
        raf = 0;
        return;
      }

      const t = (now - start) / 1000;
      const liveMic = audioLevelRef ? Math.min(1, Math.max(0, audioLevelRef.current)) : 0;

      let target = 0.38;
      if (mode === "listening") {
        target =
          liveMic > 0.03
            ? 0.25 + liveMic * 0.75
            : 0.35 + 0.32 * Math.abs(Math.sin(t * 3.1) * Math.sin(t * 1.2 + 1));
      } else if (mode === "thinking") {
        target = 0.38 + 0.18 * Math.sin(t * 4.2);
      } else if (mode === "speaking") {
        target = 0.42 + 0.46 * Math.abs(Math.sin(t * 5.2) * Math.sin(t * 1.9));
      }

      level += (target - level) * 0.16;
      applyLevel(level);

      if (showWaveform) {
        const speed = mode === "speaking" ? 6.2 : mode === "listening" ? 4.4 : 3.5;
        for (let i = 0; i < BARS; i++) {
          const barEl = waveBarRefs.current[i];
          if (!barEl) continue;
          const envelope = Math.sin((i / (BARS - 1)) * Math.PI);
          const wave = Math.abs(Math.sin(t * speed + i * 0.52)) * 0.72 + 0.28;
          const barVal = 0.12 + level * wave * (0.45 + envelope * 0.55);
          barEl.style.transform = `scaleY(${barVal.toFixed(3)})`;
        }
      }

      raf = requestAnimationFrame(loop);
    };

    const startLoop = () => {
      if (raf || (typeof document !== "undefined" && document.hidden)) return;
      start = performance.now();
      raf = requestAnimationFrame(loop);
    };

    const stopLoop = () => {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startLoop();
      }
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    if (typeof document === "undefined" || !document.hidden) {
      startLoop();
    }

    return () => {
      stopLoop();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    };
  }, [mode, paused, audioLevelRef, showWaveform, coreBars]);

  const clearHoldTimer = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pressStartRef.current = Date.now();
    isHoldingRef.current = false;

    if (onHoldStart) {
      holdTimerRef.current = setTimeout(() => {
        isHoldingRef.current = true;
        onHoldStart();
      }, HOLD_THRESHOLD_MS);
    }
  };

  const handlePointerUp = () => {
    if (disabled || pressStartRef.current === null) return;
    clearHoldTimer();
    const held = isHoldingRef.current;
    pressStartRef.current = null;
    isHoldingRef.current = false;

    if (held) {
      onHoldEnd?.();
    } else {
      onTap?.();
    }
  };

  const handlePointerCancel = () => {
    clearHoldTimer();
    if (isHoldingRef.current) {
      onHoldEnd?.();
    }
    pressStartRef.current = null;
    isHoldingRef.current = false;
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onTap?.();
    }
  };

  const coreGradient =
    mode === "thinking"
      ? "from-amber-200 via-emerald-400 to-sky-500 shadow-sky-500/35"
      : mode === "listening"
        ? "from-teal-200 via-emerald-400 to-cyan-500 shadow-emerald-500/50"
        : "from-emerald-200 via-emerald-500 to-teal-600 shadow-emerald-500/40";
  const haloGradient = getHaloGradient(mode);

  return (
    <div
      className={cn(
        "flex flex-col items-center text-center text-foreground",
        className
      )}
    >
      <button
        type="button"
        disabled={disabled}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onKeyDown={handleKeyDown}
        aria-label={ariaLabel || label || "Voice assistant microphone"}
        className={cn(
          "group relative grid place-items-center rounded-full touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-4 focus-visible:ring-offset-background disabled:opacity-60",
          isDock ? "size-[76px]" : "size-52 sm:size-56"
        )}
      >
        {/* Ambient luminous halo (pre-faded radial gradient, zero GPU blur filter) */}
        <span
          ref={haloRef}
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute rounded-full transition-opacity duration-300",
            isDock ? "-inset-3" : "-inset-4",
            mode === "idle" ? "opacity-75" : "opacity-100",
            mode === "idle" && !paused && "animate-pulse"
          )}
          style={{
            background: haloGradient,
            transform: "scale(0.89)",
            willChange: "transform, opacity",
          }}
        />

        {/* Outer breathing acoustic ring */}
        <span
          ref={outerRingRef}
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute rounded-full border border-emerald-400/30",
            isDock ? "-inset-1.5" : "inset-3"
          )}
          style={{ willChange: "transform, opacity" }}
        />

        {/* Inner acoustic ring */}
        <span
          ref={innerRingRef}
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute rounded-full border border-teal-300/35",
            isDock ? "inset-0" : "inset-8"
          )}
          style={{ willChange: "transform" }}
        />

        {/* Core liquid glass sphere */}
        <span
          ref={coreRef}
          aria-hidden="true"
          className={cn(
            "relative grid place-items-center rounded-full bg-gradient-to-br shadow-xl ring-1 ring-white/35 transition-[filter] duration-300 group-hover:brightness-110 group-active:scale-95",
            coreGradient,
            isDock ? "size-[68px]" : "size-32 sm:size-36"
          )}
          style={{ willChange: "transform" }}
        >
          {/* Specular glass top-left highlight */}
          <span className="pointer-events-none absolute inset-0 rounded-full bg-[radial-gradient(circle_at_30%_24%,rgba(255,255,255,0.68),transparent_48%)]" />

          {/* Embedded live waveform glyph inside core */}
          <span className="relative z-10 flex items-center gap-[3px]" aria-hidden="true">
            {coreBars.map(
              (base, i) => (
                <span
                  key={i}
                  ref={(el) => {
                    coreBarRefs.current[i] = el;
                  }}
                  className={cn(
                    "rounded-full bg-emerald-950/90",
                    isDock ? "w-[2.5px]" : "w-[3px]"
                  )}
                  style={{
                    height: isDock ? 22 : 34,
                    transform: `scaleY(${(base * 0.45).toFixed(3)})`,
                    willChange: "transform",
                  }}
                />
              )
            )}
          </span>
        </span>
      </button>

      {showWaveform && (
        <div className="mt-5 flex h-9 items-center gap-[3px]" aria-hidden="true">
          {Array.from({ length: BARS }, (_, i) => (
            <span
              key={i}
              ref={(el) => {
                waveBarRefs.current[i] = el;
              }}
              className={cn(
                "w-[3px] origin-center rounded-full transition-colors duration-300",
                mode === "idle"
                  ? "bg-muted-foreground/30"
                  : mode === "thinking"
                    ? "bg-sky-400/80"
                    : "bg-emerald-400"
              )}
              style={{ height: 34, transform: "scaleY(0.12)" }}
            />
          ))}
        </div>
      )}

      {label && (
        <p role="status" className="mt-3 text-sm font-semibold tracking-tight text-foreground">
          {label}
        </p>
      )}
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
