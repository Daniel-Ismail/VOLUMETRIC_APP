// The outliers per second over the last two minutes: too-high zones and lone spikes as step
// lines, the axis from 0 fitted with hysteresis.

import { useEffect, useRef } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { SpikeData } from "../../backend/types";
import { axisStyle, Y_AXIS_SIZE } from "../../lib/chartAxes";
import { finiteMax, fitLinear } from "../../lib/fit";
import { fmtCompact } from "../../lib/format";
import { SIGNAL_COLOURS } from "../../lib/theme";
import { useSize } from "../../lib/useSize";
import { useApp } from "../../state/store";

const SERIES = [
  { name: "too high", colour: SIGNAL_COLOURS.bad },
  { name: "lone spikes", colour: SIGNAL_COLOURS.warn },
] as const;

/**
 * The series as steps centred on each second, as the viewer draws them: every value holds
 * from half a second before its second to half a second after.
 */
function steps({ x, high, lone }: SpikeData["history"]): uPlot.AlignedData {
  const end = x.length > 0 ? x[x.length - 1] + 0.5 : 0;
  const hold = (y: number[]) => [...y, y[y.length - 1] ?? 0];
  return [[...x.map((v) => v - 0.5), end], hold(high), hold(lone)];
}

export function RateChart({ history }: { history: SpikeData["history"] }) {
  const theme = useApp((s) => s.resolvedTheme);
  const box = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const size = useSize(box);
  /** The top of the axis, kept between updates so it only moves when the data needs it. */
  const top = useRef(5);
  const latest = useRef(history);
  latest.current = history;
  const ready = size.w > 0 && size.h > 0;
  const x0 = history.x[0] ?? -119;
  const x1 = history.x[history.x.length - 1] ?? 0;

  useEffect(() => {
    if (!ready || !box.current) return;
    const axis = axisStyle();
    const opts: uPlot.Options = {
      width: size.w,
      height: size.h,
      legend: { show: false },
      cursor: { show: false },
      scales: {
        x: { time: false, range: () => [x0, x1] },
        y: { range: () => [0, top.current] },
      },
      axes: [
        { ...axis, label: "seconds ago", labelSize: 16, size: 24 },
        { ...axis, size: Y_AXIS_SIZE, values: (_u, splits) => splits.map((v) => fmtCompact(v, 3)) },
      ],
      series: [
        {},
        ...SERIES.map(({ colour }) => ({
          stroke: colour,
          width: 1.3,
          points: { show: false },
          paths: uPlot.paths.stepped!({ align: 1 }),
        })),
      ],
    };
    const p = new uPlot(opts, steps(latest.current), box.current);
    plot.current = p;
    return () => {
      p.destroy();
      plot.current = null;
    };
    // The size follows in its own effect; the colours come from the theme.
  }, [ready, theme, x0, x1]);

  useEffect(() => {
    plot.current?.setSize({ width: size.w, height: size.h });
  }, [size]);

  useEffect(() => {
    top.current = fitLinear(top.current, Math.max(finiteMax(history.high), finiteMax(history.lone)));
    plot.current?.setData(steps(history));
  }, [history]);

  return (
    <div ref={box} role="img" aria-label="OUTLIERS PER SECOND chart" className="relative min-h-0 flex-1">
      <ul className="absolute left-12 top-1 z-10 flex gap-4 text-xs text-ink">
        {SERIES.map(({ name, colour }) => (
          <li key={name} className="flex items-center gap-1">
            <span className="h-0.5 w-4" style={{ background: colour }} />
            {name}
          </li>
        ))}
      </ul>
    </div>
  );
}
