// The spike monitor's colour map: from the panel colour through yellow and orange to dark red,
// as the viewer's SPIKE_CMAP.

/** The colour stops, in order: position 0..1 and colour. */
export const SPIKE_CMAP: readonly (readonly [number, string])[] = [
  [0.0, "#F5F8FB"],
  [0.15, "#FFE9A8"],
  [0.45, "#F7A23B"],
  [0.75, "#E4572E"],
  [1.0, "#9E1B32"],
];

function channels(hex: string): number[] {
  const v = parseInt(hex.substring(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** The colour at `t` (clamped to 0..1, NaN as 0) as "#RRGGBB", linear in RGB between stops. */
export function spikeColor(t: number): string {
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  let i = 1;
  while (i < SPIKE_CMAP.length - 1 && SPIKE_CMAP[i][0] < x) i++;
  const [t0, c0] = SPIKE_CMAP[i - 1];
  const [t1, c1] = SPIKE_CMAP[i];
  const a = channels(c0);
  const b = channels(c1);
  const k = (x - t0) / (t1 - t0);
  return `#${a
    .map((v, j) => Math.round(v + (b[j] - v) * k).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;
}
