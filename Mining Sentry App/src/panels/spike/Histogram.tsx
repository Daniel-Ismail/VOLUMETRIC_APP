// A histogram of the spike monitor: counts per 20 mm bin as a step line on a log axis from 0.8
// (the viewer's `drawstyle="steps-mid"`), with a dashed limit line and its label.

import { useEffect, useRef } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { SpikeBins } from "../../backend/types";
import { axisStyle, CHART_FONT_PX, chartFont, Y_AXIS_SIZE } from "../../lib/chartAxes";
import { finiteMax, fitLog } from "../../lib/fit";
import { fmtCompact } from "../../lib/format";
import { SIGNAL_COLOURS } from "../../lib/theme";
import { useSize } from "../../lib/useSize";
import { useApp } from "../../state/store";

/** The bottom of the log axis, so a bin of one still shows. */
const FLOOR = 0.8;

export interface HistogramProps {
  /** Names the chart for assistive technology and tests. */
  label: string;
  bins: SpikeBins;
  /** The x axis (mm). */
  range: [number, number];
  xLabel: string;
  /** The limit: where its dashed line goes (mm) and its text. */
  line: { x: number; label: string };
  /** The colour of the line and its text. */
  colour: string;
  /** The side of the line the text sits on. */
  side: "left" | "right";
}

/** Line width of the steps, as the viewer's (`lw=1.4`). */
const STEP_WIDTH = 1.4;

/**
 * The runs of a step line drawn as matplotlib's `drawstyle="steps-mid"` draws it: each bin's
 * level spans from halfway to the previous centre to halfway to the next one (the first bin
 * starts and the last one ends at its centre), neighbouring levels are joined by a vertical
 * step, and an empty bin (null or not a number) breaks the line. Points are [x, y] in the
 * data's units.
 */
export function midSteps(xs: ArrayLike<number>, ys: ArrayLike<number | null | undefined>): [number, number][][] {
  const n = Math.min(xs.length, ys.length);
  const runs: [number, number][][] = [];
  let run: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const y = ys[i];
    if (y === null || y === undefined || !Number.isFinite(y)) {
      if (run.length > 0) runs.push(run);
      run = [];
      continue;
    }
    const left = i === 0 ? xs[0] : (xs[i - 1] + xs[i]) / 2;
    const right = i === n - 1 ? xs[i] : (xs[i] + xs[i + 1]) / 2;
    run.push([left, y], [right, y]);
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/**
 * uPlot's path for the steps of {@link midSteps}: its own `stepped` builder puts a step only
 * at a point's left or right, not halfway between two.
 */
export const stepsMid: uPlot.Series.PathBuilder = (u, seriesIdx) => {
  const stroke = new Path2D();
  const xs = u.data[0] as ArrayLike<number>;
  const ys = u.data[seriesIdx] as ArrayLike<number | null | undefined>;
  for (const run of midSteps(xs, ys)) {
    run.forEach(([x, y], k) => {
      const px = u.valToPos(x, "x", true);
      const py = u.valToPos(y, "y", true);
      if (k === 0) stroke.moveTo(px, py);
      else stroke.lineTo(px, py);
    });
  }
  return { stroke, fill: null, clip: null, flags: 0 };
};

/** The powers of ten from 1 up to `top`: the ticks of the log axis. */
function decades(top: number): number[] {
  const out: number[] = [];
  for (let v = 1; v <= top * 1.0001; v *= 10) out.push(v);
  return out;
}

export function Histogram({ label, bins, range, xLabel, line, colour, side }: HistogramProps) {
  const theme = useApp((s) => s.resolvedTheme);
  const box = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const size = useSize(box);
  /** The top of the log axis, from 10 on. */
  const top = useRef(10);
  const latest = useRef({ bins, line, range });
  latest.current = { bins, line, range };
  const ready = size.w > 0 && size.h > 0;

  useEffect(() => {
    if (!ready || !box.current) return;
    const axis = axisStyle();
    const opts: uPlot.Options = {
      width: size.w,
      height: size.h,
      legend: { show: false },
      cursor: { show: false },
      scales: {
        x: { time: false, range: () => latest.current.range },
        y: { distr: 3, range: () => [FLOOR, top.current] },
      },
      axes: [
        { ...axis, label: xLabel, labelSize: 16, size: 24 },
        {
          ...axis,
          size: Y_AXIS_SIZE,
          splits: () => decades(top.current),
          // Every decade keeps its label.
          filter: (_u, splits) => splits,
          values: (_u, splits) => splits.map((v) => fmtCompact(v, 3)),
        },
      ],
      series: [
        {},
        {
          stroke: SIGNAL_COLOURS.accent,
          width: STEP_WIDTH,
          points: { show: false },
          paths: stepsMid,
        },
      ],
      hooks: {
        // The limit: a dashed line across the plot with its text at the top, 93 % up.
        draw: [
          (u) => {
            const { x, label: text } = latest.current.line;
            const [lo, hi] = latest.current.range;
            if (!(x >= lo && x <= hi)) return;
            const { ctx, bbox } = u;
            const px = Math.round(u.valToPos(x, "x", true)) + 0.5;
            const r = uPlot.pxRatio;
            ctx.save();
            ctx.strokeStyle = colour;
            ctx.lineWidth = 1.3 * r;
            ctx.setLineDash([4 * r, 3 * r]);
            ctx.beginPath();
            ctx.moveTo(px, bbox.top);
            ctx.lineTo(px, bbox.top + bbox.height);
            ctx.stroke();
            ctx.fillStyle = colour;
            ctx.font = chartFont(Math.round(CHART_FONT_PX * r), true);
            ctx.textAlign = side;
            ctx.textBaseline = "top";
            ctx.fillText(text, px, bbox.top + 0.07 * bbox.height);
            ctx.restore();
          },
        ],
      },
    };
    const p = new uPlot(opts, [latest.current.bins.x, latest.current.bins.y], box.current);
    plot.current = p;
    return () => {
      p.destroy();
      plot.current = null;
    };
    // The size follows in its own effect; the colours come from the theme.
  }, [ready, theme, xLabel, colour, side]);

  useEffect(() => {
    plot.current?.setSize({ width: size.w, height: size.h });
  }, [size]);

  useEffect(() => {
    top.current = fitLog(top.current, finiteMax(bins.y));
    plot.current?.setData([bins.x, bins.y]);
  }, [bins, line, range]);

  return <div ref={box} role="img" aria-label={label} className="relative min-h-0 flex-1" />;
}
