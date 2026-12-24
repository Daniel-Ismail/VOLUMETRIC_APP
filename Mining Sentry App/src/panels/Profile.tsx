// CROSS-BELT PROFILE: the highest point of every column across the belt, as a filled line.

import { useEffect, useRef } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { Snapshot } from "../backend/types";
import { g6 } from "../lib/format";
import { themeColour } from "../lib/theme";
import { UNITS, type Unit } from "../lib/units";
import { useSize } from "../lib/useSize";
import { useApp } from "../state/store";

const FONT = "11px 'Source Sans 3 Variable', system-ui, sans-serif";
/** The alpha of the profile's fill, 14 %, as the last two digits of "#rrggbbaa". */
const FILL_ALPHA = "24";

/**
 * The profile in the display unit: the positions across the belt and the highest point of
 * each column, null where no sensor sees the column.
 */
export function profileSeries(snap: Snapshot, unit: Unit): [number[], (number | null)[]] {
  const f = UNITS[unit].f;
  const xs = Array.from(snap.arrays.xs ?? [], (x) => x / f);
  const ys = Array.from(snap.arrays.profile ?? [], (v) => (Number.isNaN(v) ? null : v / f));
  return [xs, ys];
}

/** The plot's options: x over the top view's limits, y from 0 to 1.02 × the belt height. */
function options(snap: Snapshot, unit: Unit, w: number, h: number): uPlot.Options {
  const f = UNITS[unit].f;
  const xs = snap.arrays.xs;
  const x0 = xs[0];
  const x1 = xs[xs.length - 1];
  const pad = 0.15 * 0.18 * (x1 - x0);
  const axis = {
    stroke: themeColour("muted"),
    font: FONT,
    labelFont: FONT,
    grid: { stroke: themeColour("line"), width: 1 },
    ticks: { stroke: themeColour("line"), width: 1, size: 4 },
    values: (_: uPlot, splits: number[]) => splits.map(g6),
  };
  return {
    width: w,
    height: h,
    legend: { show: false },
    cursor: { show: false },
    scales: {
      x: { time: false, range: () => [(x0 - pad) / f, (x1 + pad) / f] },
      y: { range: () => [0, (1.02 * snap.h_mm) / f] },
    },
    // The x axis keeps only the room its ticks and title need, so a short panel keeps a plot.
    axes: [{ ...axis, label: `X across (${unit})`, size: 32, labelSize: 20 }, { ...axis, size: 48 }],
    series: [
      {},
      { stroke: themeColour("accent"), width: 1.6, fill: `${themeColour("accent")}${FILL_ALPHA}`, points: { show: false }, spanGaps: false },
    ],
  };
}

export function Profile() {
  const snap = useApp((s) => s.snapshot);
  const settings = useApp((s) => s.settings);
  const theme = useApp((s) => s.resolvedTheme);
  const box = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const latest = useRef(snap);
  latest.current = snap;
  const size = useSize(box);
  const unit = (settings?.units ?? snap?.unit ?? "mm") as Unit;
  const ready = snap !== null && size.w > 0 && size.h > 0;
  // The plot is built again when its scales change: unit, belt height or width of the belt.
  const xs = snap?.arrays.xs;
  const shape = snap && xs ? `${snap.h_mm} ${xs[0]} ${xs[xs.length - 1]}` : "";

  useEffect(() => {
    const s = latest.current;
    if (!ready || !s || !holder.current) return;
    const p = new uPlot(options(s, unit, size.w, size.h), profileSeries(s, unit), holder.current);
    plot.current = p;
    return () => {
      p.destroy();
      plot.current = null;
    };
    // The size follows in its own effect; building again on every resize is not needed.
  }, [ready, unit, shape, theme]);

  useEffect(() => {
    plot.current?.setSize({ width: size.w, height: size.h });
  }, [size]);

  useEffect(() => {
    if (snap) plot.current?.setData(profileSeries(snap, unit));
  }, [snap, unit]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2">
      <span className="text-xs text-muted">max height over Y</span>
      <div ref={box} className="relative min-h-0 flex-1">
        {snap ? (
          <div ref={holder} className="absolute inset-0" />
        ) : (
          <div className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
            WAITING FOR DATA
          </div>
        )}
      </div>
    </div>
  );
}
