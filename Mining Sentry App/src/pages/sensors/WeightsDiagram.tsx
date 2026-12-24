// The fusion weights across the belt: a tent per sensor in its colour, the overlaps of
// neighbours marked, the sensors on the axis.

import { sensorCentres, tentPoints } from "./weights";

/** The drawing's height for a weight of 1, in its own units; its width is the belt's in mm. */
const TOP = 100;

export interface WeightsDiagramProps {
  n: number;
  /** Half the ground of one sensor, and the distance between two sensors (mm). */
  half_mm: number;
  spacing_mm: number;
  /** The colour of each sensor, S1 first. */
  colours: readonly string[];
  /** Per sensor: set aside. Its tent is dimmed and the others weigh as if it were not there. */
  aside: readonly boolean[];
}

export function WeightsDiagram({ n, half_mm: half, spacing_mm: spacing, colours, aside }: WeightsDiagramProps) {
  const centres = sensorCentres(n, spacing);
  const x0 = Math.min(...centres) - half;
  const width = Math.max(...centres) + half - x0;
  const left = (x: number) => `${(100 * (x - x0)) / width}%`;
  const all = centres.map((_, s) => s);
  const used = all.filter((s) => !aside[s]);
  // Where the ground of two neighbours in use overlaps: its middle and its name.
  const overlaps = used.slice(1).flatMap((s, i) => {
    const before = used[i];
    if (centres[s] - centres[before] >= 2 * half) return [];
    return [{ x: (centres[before] + centres[s]) / 2, name: `overlap ${before + 1}·${s + 1}` }];
  });
  const outline = (s: number) =>
    [[centres[s] - half, 0], ...tentPoints(s, centres, half, aside), [centres[s] + half, 0]]
      .map(([x, w]) => `${x},${TOP * (1 - w)}`)
      .join(" ");
  return (
    <div className="flex shrink-0 flex-col gap-1 text-xs">
      <div className="relative h-4 text-muted">
        {overlaps.map(({ x, name }) => (
          <span key={name} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: left(x) }}>
            {name}
          </span>
        ))}
      </div>
      <svg
        role="img"
        aria-label="fusion weights"
        viewBox={`${x0} 0 ${width} ${TOP}`}
        preserveAspectRatio="none"
        className="h-20 w-full overflow-visible"
      >
        {all.filter((s) => aside[s]).map((s) => (
          <polygon
            key={s}
            points={outline(s)}
            fillOpacity={0.15}
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
            className="fill-muted stroke-muted"
          />
        ))}
        {used.map((s) => (
          <polygon
            key={s}
            points={outline(s)}
            fill={colours[s]}
            fillOpacity={0.7}
            stroke={colours[s]}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {overlaps.map(({ x, name }) => (
          <line
            key={name}
            x1={x}
            x2={x}
            y1={0}
            y2={TOP}
            vectorEffect="non-scaling-stroke"
            strokeDasharray="3 3"
            className="stroke-ink"
          />
        ))}
        <line x1={x0} x2={x0 + width} y1={TOP} y2={TOP} vectorEffect="non-scaling-stroke" className="stroke-muted" />
      </svg>
      <div className="relative h-4 font-semibold">
        {centres.map((x, s) => (
          <span
            key={s}
            className={`absolute -translate-x-1/2 whitespace-nowrap ${aside[s] ? "text-muted" : ""}`}
            style={{ left: left(x), color: aside[s] ? undefined : colours[s] }}
          >
            {`S${s + 1}${aside[s] ? " · set aside" : ""}`}
          </span>
        ))}
      </div>
    </div>
  );
}
