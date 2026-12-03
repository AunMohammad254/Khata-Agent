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
  const [display, setDisplay] = React.useState(value);

  React.useEffect(() => {
    motionVal.set(value);
  }, [value, motionVal]);

  React.useEffect(() => {
    const unsub = spring.on("change", (latest) => {
      setDisplay(Math.round(latest));
    });
    return unsub;
  }, [spring]);

  return (
    <span className={cn("ltr-nums", className)}>
      {masked ? "Rs •••••" : `${prefix}${formatPKR(display)}`}
    </span>
  );
}
