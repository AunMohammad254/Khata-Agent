"use client";

import * as React from "react";
import { useMotionValue, useSpring } from "framer-motion";
import { cn, formatPKR } from "@/lib/utils";

interface NumberTickerProps {
  value: number;
  masked?: boolean;
  prefix?: string;
  className?: string;
}

export function NumberTicker({ value, masked = false, prefix = "", className }: NumberTickerProps) {
  const motionVal = useMotionValue(value);
  const spring = useSpring(motionVal, { stiffness: 120, damping: 24, mass: 0.7 });
  const spanRef = React.useRef<HTMLSpanElement>(null);
  const maskedRef = React.useRef(masked);
  const prefixRef = React.useRef(prefix);
  const hasHydratedNonZeroRef = React.useRef(value !== 0);
  const prevValueRef = React.useRef(value);
  const lastRenderedRef = React.useRef(Math.round(value));

  maskedRef.current = masked;
  prefixRef.current = prefix;

  const isFirstHydrationJump =
    !hasHydratedNonZeroRef.current && prevValueRef.current === 0 && value !== 0;

  React.useEffect(() => {
    if (value === prevValueRef.current) return;

    const shouldSkipInitialZeroAnimation =
      !hasHydratedNonZeroRef.current && prevValueRef.current === 0 && value !== 0;

    prevValueRef.current = value;
    if (value !== 0) {
      hasHydratedNonZeroRef.current = true;
    }

    if (shouldSkipInitialZeroAnimation) {
      motionVal.jump(value);
      spring.jump(value);
      const rounded = Math.round(value);
      lastRenderedRef.current = rounded;
      if (!maskedRef.current && spanRef.current) {
        spanRef.current.textContent = `${prefixRef.current}${formatPKR(rounded)}`;
      }
      return;
    }

    motionVal.set(value);
  }, [value, motionVal, spring]);

  React.useEffect(() => {
    const unsub = spring.on("change", (latest) => {
      if (maskedRef.current || !spanRef.current) return;
      const rounded = Math.round(latest);
      if (rounded === lastRenderedRef.current) return;
      lastRenderedRef.current = rounded;
      spanRef.current.textContent = `${prefixRef.current}${formatPKR(rounded)}`;
    });
    return unsub;
  }, [spring]);

  React.useEffect(() => {
    if (!spanRef.current) return;
    if (masked) {
      spanRef.current.textContent = "Rs •••••";
      return;
    }
    const current = Math.round(spring.get());
    lastRenderedRef.current = current;
    spanRef.current.textContent = `${prefix}${formatPKR(current)}`;
  }, [masked, prefix, spring]);

  const initialDisplay = isFirstHydrationJump ? value : Math.round(spring.get());

  return (
    <span ref={spanRef} className={cn("ltr-nums", className)}>
      {masked ? "Rs •••••" : `${prefix}${formatPKR(initialDisplay)}`}
    </span>
  );
}
