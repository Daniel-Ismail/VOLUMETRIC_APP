import type { ReactNode } from "react";
import type { Tone } from "../backend/types";
import { Sparkline } from "./Sparkline";
import { TONE_BORDER, TONE_TEXT } from "./tone";

export interface FigureProps {
  caption: string;
  /** Muted text at the top right: where the value comes from, or since when it counts. */
  qualifier?: ReactNode;
  value: string;
  unit?: ReactNode;
  tone?: Tone;
  /** One of several inside a card: no box of its own, and a smaller value. */
  compact?: boolean;
  /** The trend below the value, with its colour. */
  spark?: ArrayLike<number> | null;
  sparkColour?: string;
  /** The warning that belongs to this figure, shown while in force. */
  warning?: { text: string; tone: Tone } | null;
  /** A control at the right of the value. */
  action?: ReactNode;
  /** What stands below the value. */
  children?: ReactNode;
}

/** A key figure on a card of its own: caption and qualifier, the large value with its unit, its trend. */
export function Figure({
  caption, qualifier, value, unit, tone = "ink", compact = false, spark, sparkColour = "currentColor", warning, action, children,
}: FigureProps) {
  return (
    <div
      role="group"
      aria-label={caption}
      className={`flex min-w-0 flex-col gap-1 ${
        compact
          ? ""
          : `rounded-card border bg-surface px-4 py-3 short:py-2 ${warning ? TONE_BORDER[warning.tone] : "border-line"}`
      }`}
    >
      <div className="flex items-baseline justify-between gap-2 text-xs text-muted">
        <span className="truncate">{caption}</span>
        {qualifier && <span className="shrink-0">{qualifier}</span>}
      </div>
      <div className={`flex items-center gap-2 ${compact ? "min-h-8" : "min-h-10 short:min-h-8"}`}>
        <span className="flex min-w-0 items-baseline gap-2 whitespace-nowrap">
          <span className={`num ${compact ? "text-lg leading-8" : "text-xl leading-10 short:leading-8"} font-semibold ${TONE_TEXT[tone]}`}>{value}</span>
          {unit && <span className={`truncate text-muted ${compact ? "text-sm" : "text-md"}`}>{unit}</span>}
        </span>
        {action && <span className="ml-auto shrink-0">{action}</span>}
      </div>
      {/* Where there is little room the warning takes the place of the trend. */}
      {spark && <Sparkline values={spark} colour={sparkColour} className={warning ? "h-9 short:hidden" : "h-9 short:h-5"} />}
      {warning && (
        <p role="status" className={`whitespace-pre-wrap text-sm font-semibold ${TONE_TEXT[warning.tone]}`}>
          {warning.text}
        </p>
      )}
      {children}
    </div>
  );
}
