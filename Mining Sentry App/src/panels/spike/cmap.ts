// The spike monitor's colour map: from the panel colour through yellow and orange to dark red,
// as the viewer's SPIKE_CMAP. The viewer's panel is light; here the map starts from the panel
// colour of the theme in force, so an empty zone reads as the panel it sits on.

import { themeColour } from "../../lib/theme";

/** The colour stops after the first (the panel colour), in order: position 0..1 and colour. */
export const SPIKE_STOPS: readonly (readonly [number, string])[] = [
  [0.15, "#FFE9A8"],
  [0.45, "#F7A23B"],
  [0.75, "#E4572E"],
  [1.0, "#9E1B32"],
];

/** The channels of a "#rrggbb" colour; other forms (3 digits, rgb()) are not read. */
function channels(hex: string): number[] {
  const v = parseInt(hex.substring(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/**
 * The colour at `t` (clamped to 0..1, NaN as 0) as "#RRGGBB", linear in RGB between stops; 0
 * is `panel`, by default the theme's panel colour read when called. Every colour must be
 * written "#rrggbb", as the theme tokens of styles/tailwind.css are.
 */
export function spikeColor(t: number, panel: string = themeColour("surface")): string {
  const stops: (readonly [number, string])[] = [[0, panel], ...SPIKE_STOPS];
  const x = Number.isNaN(t) ? 0 : Math.min(1, Math.max(0, t));
  let i = 1;
  while (i < stops.length - 1 && stops[i][0] < x) i++;
  const [t0, c0] = stops[i - 1];
  const [t1, c1] = stops[i];
  const a = channels(c0);
  const b = channels(c1);
  const k = (x - t0) / (t1 - t0);
  return `#${a
    .map((v, j) => Math.round(v + (b[j] - v) * k).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;
}
