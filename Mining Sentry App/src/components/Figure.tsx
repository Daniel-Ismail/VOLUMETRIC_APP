import type { ReactNode } from "react";
import type { Tone } from "../backend/types";
import { Sparkline } from "./Sparkline";
import { TONE_BORDER, TONE_TEXT } from "./tone";

export interface FigureProps {
  caption: string;
  /** Muted text at the top right: where the value comes from, or since when it counts. */
  qualifier?: ReactNode;
  /** Without one the card shows only what stands in it. */
  value?: string;
  unit?: ReactNode;
  /** A muted line under the value. */
  sub?: ReactNode;
  tone?: Tone;
  /** One of several inside a card: no box of its own, and a smaller value, smaller still in a narrow window. */
  compact?: boolean;
  /** The trend below the value, with its colour. */
  spark?: ArrayLike<number> | null;
  sparkColour?: string;
  /** The warning that belongs to this figure, shown while in force. */
  warning?: { text: string; tone: Tone } | null;
  /** A control at the top right corner. */
  action?: ReactNode;
  /** What stands below the value. */
  children?: ReactNode;
}

/** A key figure on a card of its own: caption and qualifier, the large value with its unit, its trend. */
export function Figure({
  caption, qualifier, value, unit, sub, tone = "ink", compact = false, spark, sparkColour = "currentColor", warning, action, children,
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
      <div className="flex items-center justify-between gap-2 text-xs text-muted">
        <span className="truncate">{caption}</span>
        {(qualifier || action) && (
          <span className="flex shrink-0 items-center gap-2">
            {qualifier}
            {/* The control is higher than the line: it reaches into the room around it. */}
            {action && <span className="-my-2 -mr-2 inline-flex">{action}</span>}
          </span>
        )}
      </div>
      {value !== undefined && (
        <div className={`flex min-w-0 items-baseline gap-2 whitespace-nowrap ${compact ? "min-h-8" : "min-h-10 short:min-h-8"}`}>
          <span className={`num ${compact ? "text-lg leading-8 narrow:text-md" : "text-xl leading-10 short:leading-8"} font-semibold ${TONE_TEXT[tone]}`}>{value}</span>
          {unit && <span className={`truncate text-muted ${compact ? "text-sm" : "text-md"}`}>{unit}</span>}
        </div>
      )}
      {/* The line shares the room of the trend, so a card with both is no higher than one with either. */}
      {sub && <p className="text-sm leading-4 text-muted short:-mt-1 short:text-xs short:leading-3">{sub}</p>}
      {/* A warning takes the place of the trend, so that the card does not grow with it. */}
      {spark && (
        <Sparkline
          values={spark}
          colour={sparkColour}
          className={`${sub ? "h-4 short:-mt-0.5 short:h-2.5" : "h-9 short:h-5"} ${warning ? "hidden" : ""}`}
        />
      )}
      {warning && (
        <p
          role="status"
          className={`whitespace-pre-wrap text-sm leading-4 font-semibold short:-mt-1 short:text-xs short:leading-3 ${TONE_TEXT[warning.tone]}`}
        >
          {warning.text}
        </p>
      )}
      {children}
    </div>
  );
}
