// The colour legend of the 3D view, over the scene's top right corner.

import { paletteStops, type PaletteName } from "../../lib/palette";
import { ulen, type Unit } from "../../lib/units";

/** The bar and its distance from the scene's corner (px); the picture of the view uses them too. */
export const LEGEND_BAR = { width: 10, height: 120, inset: 16 };

export interface LegendSpec {
  palette: PaletteName;
  /** The colour range (mm). */
  lo: number;
  hi: number;
  unit: Unit;
}

/** The labels at the top, the middle and the foot of the bar; the last one names the unit. */
export function legendTexts({ lo, hi, unit }: LegendSpec): [string, string, string] {
  return [ulen(hi, unit), ulen((lo + hi) / 2, unit), `${ulen(lo, unit)} ${unit}`];
}

export function Legend(spec: LegendSpec) {
  const { width, height, inset } = LEGEND_BAR;
  const stops = paletteStops(spec.palette).map(([t, c]) => `${c} ${t * 100}%`).join(", ");
  return (
    <div
      role="group"
      aria-label="height legend"
      className="pointer-events-none absolute flex gap-2 text-xs text-muted"
      style={{ top: inset, right: inset, height }}
    >
      <div className="flex flex-col items-end justify-between">
        {/* Each label is centred on its height of the bar. */}
        {legendTexts(spec).map((text, i) => (
          <span key={i} className="flex h-0 items-center whitespace-pre">{text}</span>
        ))}
      </div>
      <div className="rounded-sm border border-control-line" style={{ width, background: `linear-gradient(to top, ${stops})` }} />
    </div>
  );
}
