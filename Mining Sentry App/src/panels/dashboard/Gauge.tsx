// BELT TRACKING gauge: the belt seen from above with the set centre, the wander limits, the
// swing of the load as a band and the load centre now as a dot, and the engine's text under it.

import { useEffect, useState } from "react";
import type { DashboardData, Tone } from "../../backend/types";
import { TONE_TEXT } from "../../components/tone";
import { fitRange } from "../../lib/fit";

/** Fill classes of the tones the gauge's band and marker take. */
const TONE_SHAPE: Readonly<Record<Tone, string>> = {
  ink: "fill-ink",
  muted: "fill-muted",
  ok: "fill-ok",
  warn: "fill-warn",
  bad: "fill-bad",
  accent: "fill-accent",
};

/** The strip's height and, inside it, the band's and the marker's place (px), as the viewer's. */
const STRIP_H = 32;
const BAND_Y = 7;
const BAND_H = 18;
const MARK_Y = 16;

export interface GaugeProps {
  gauge: DashboardData["gauge"];
  label?: string;
  /** The strip alone, where the tracking's text stands beside the gauge already. */
  compact?: boolean;
}

export function Gauge({ gauge, label = "BELT TRACKING gauge", compact = false }: GaugeProps) {
  /** The x range in the display unit, kept between updates; the viewer starts at ±100. */
  const [[lo, hi], setRange] = useState<[number, number]>([-100, 100]);
  useEffect(() => setRange((r) => fitRange(r, -gauge.reach, gauge.reach, true)), [gauge.reach]);
  /** A position across the belt as a share of the strip's width. */
  const at = (v: number) => `${((v - lo) / (hi - lo)) * 100}%`;
  const { offset, pp, lim } = gauge;
  const have = offset !== null && Number.isFinite(offset);

  return (
    <div className="flex flex-col gap-1">
      <svg role="img" aria-label={label} width="100%" height={STRIP_H} className="block overflow-visible">
        <rect x="0.5" y="0.5" width="100%" height={STRIP_H - 1} className="fill-chrome stroke-line" strokeWidth={1} />
        <line x1={at(0)} x2={at(0)} y1={0} y2={STRIP_H} className="stroke-muted" strokeWidth={1} />
        {[lim, -lim].map((v, i) => (
          <line key={i} data-part="limit" x1={at(v)} x2={at(v)} y1={0} y2={STRIP_H} className="stroke-bad" strokeWidth={1} strokeDasharray="4 3" />
        ))}
        {have && pp > 0 && (
          <rect
            data-part="swing"
            x={at(offset - pp / 2)}
            y={BAND_Y}
            width={`${(pp / (hi - lo)) * 100}%`}
            height={BAND_H}
            opacity={0.25}
            className={TONE_SHAPE[gauge.band_tone]}
          />
        )}
        {have && (
          <circle
            data-part="marker"
            cx={at(offset)}
            cy={MARK_Y}
            r={4.5}
            strokeWidth={1}
            className={`stroke-surface ${TONE_SHAPE[gauge.marker_tone]}`}
          />
        )}
      </svg>
      {!compact && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="shrink-0 text-muted">◄ LEFT</span>
          <span className={`min-w-0 text-center whitespace-pre-wrap font-semibold ${TONE_TEXT[gauge.tone]}`}>{gauge.text}</span>
          <span className="shrink-0 text-muted">RIGHT ►</span>
        </div>
      )}
    </div>
  );
}
