// One of the dashboard's ten-minute trends: a line over the last 10 minutes, its axis fitted
// to the data with hysteresis, and level lines (zero, limits, the set speed) across it.

import { useEffect, useRef } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { fitRange } from "../../lib/fit";
import { fmtCompact } from "../../lib/format";
import { themeColour } from "../../lib/theme";
import { useSize } from "../../lib/useSize";
import { useApp } from "../../state/store";

const FONT = "11px 'Inter Variable', system-ui, sans-serif";
/** The x axis: minutes before now, ticks every 2 minutes. */
const X_TICKS = [-10, -8, -6, -4, -2, 0];

/** A level drawn across the whole trend. */
export interface TrendLevel {
  value: number;
  colour: string;
  dashed?: boolean;
}

export interface TrendProps {
  /** Names the chart for assistive technology and tests. */
  label: string;
  /** Minutes relative to now, ascending. */
  x: number[];
  /** The values; null breaks the line. */
  y: (number | null)[];
  colour: string;
  /** The data's extent the axis is fitted to. */
  lo: number;
  hi: number;
  /** Keep the axis symmetric about zero. */
  sym?: boolean;
  levels?: TrendLevel[];
  /** Show "minutes ago" under the x axis. */
  xLabel?: boolean;
}

export function Trend({ label, x, y, colour, lo, hi, sym = false, levels = [], xLabel = false }: TrendProps) {
  const theme = useApp((s) => s.resolvedTheme);
  const box = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const size = useSize(box);
  /** The fitted y range, kept between updates so the axis only moves when the data needs it. */
  const range = useRef<[number, number]>([0, 1]);
  const latest = useRef({ x, y, levels });
  latest.current = { x, y, levels };
  const ready = size.w > 0 && size.h > 0;

  useEffect(() => {
    if (!ready || !box.current) return;
    const axis = {
      stroke: themeColour("muted"),
      font: FONT,
      labelFont: FONT,
      grid: { stroke: themeColour("line"), width: 0.5 },
      ticks: { stroke: themeColour("line"), width: 1, size: 3 },
    };
    const opts: uPlot.Options = {
      width: size.w,
      height: size.h,
      legend: { show: false },
      cursor: { show: false },
      scales: {
        x: { time: false, range: () => [-10, 0] },
        y: { range: () => range.current },
      },
      axes: [
        {
          ...axis,
          splits: () => X_TICKS,
          values: (_u, splits) => splits.map((m) => (m === 0 ? "now" : `${-m} min`)),
          ...(xLabel ? { label: "minutes ago", labelSize: 16 } : {}),
          size: 24,
        },
        { ...axis, size: 48, values: (_u, splits) => splits.map((v) => fmtCompact(v, 3)) },
      ],
      series: [{}, { stroke: colour, width: 1.3, points: { show: false }, spanGaps: false }],
      hooks: {
        // Levels go above the grid and below the line.
        drawAxes: [
          (u) => {
            const { ctx, bbox } = u;
            const [b, t] = range.current;
            for (const level of latest.current.levels) {
              if (!(level.value >= b && level.value <= t)) continue;
              const py = Math.round(u.valToPos(level.value, "y", true)) + 0.5;
              ctx.save();
              ctx.strokeStyle = level.colour;
              ctx.lineWidth = uPlot.pxRatio;
              ctx.setLineDash(level.dashed ? [4 * uPlot.pxRatio, 3 * uPlot.pxRatio] : []);
              ctx.beginPath();
              ctx.moveTo(bbox.left, py);
              ctx.lineTo(bbox.left + bbox.width, py);
              ctx.stroke();
              ctx.restore();
            }
          },
        ],
      },
    };
    const { x: xs, y: ys } = latest.current;
    const p = new uPlot(opts, [xs, ys], box.current);
    plot.current = p;
    return () => {
      p.destroy();
      plot.current = null;
    };
    // The size follows in its own effect; the colours come from the theme.
  }, [ready, theme, colour, xLabel]);

  useEffect(() => {
    plot.current?.setSize({ width: size.w, height: size.h });
  }, [size]);

  useEffect(() => {
    range.current = fitRange(range.current, lo, hi, sym);
    plot.current?.setData([x, y]);
  }, [x, y, lo, hi, sym, levels]);

  return <div ref={box} role="img" aria-label={label} className="relative min-h-0 flex-1" />;
}
