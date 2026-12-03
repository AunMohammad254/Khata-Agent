import * as React from "react";

const STANDARD_PATH =
  "M 26 128 A 102 102 0 1 1 128 230 H 44 A 18 18 0 0 1 26 212 Z  " +
  "M 66 82 Q 93 78 120 94 V 176 Q 93 160 66 164 Z  " +
  "M 140 94 Q 167 78 194 82 V 164 Q 167 160 140 176 Z";

const SMALL_PATH =
  "M 22 128 A 106 106 0 1 1 128 234 H 40 A 18 18 0 0 1 22 216 Z  " +
  "M 60 76 Q 89 72 118 90 V 180 Q 89 162 60 166 Z  " +
  "M 142 90 Q 171 72 200 76 V 166 Q 171 162 142 180 Z";

export interface BrandMarkProps extends React.SVGProps<SVGSVGElement> {
  size?: number;
  title?: string;
}

/**
 * Khata Agent ("Munshi") — Bol Khata Voice Bubble mark.
 * Automatically uses the opened small-size optical cut at <= 24 px.
 */
export function BrandMark({
  size = 28,
  title,
  className,
  ...props
}: BrandMarkProps) {
  const d = size <= 24 ? SMALL_PATH : STANDARD_PATH;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 256 256"
      width={size}
      height={size}
      fill="none"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={className}
      {...props}
    >
      {title ? <title>{title}</title> : null}
      <path fill="currentColor" fillRule="evenodd" d={d} />
    </svg>
  );
}
