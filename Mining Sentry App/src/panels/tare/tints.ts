// The tint of a tare cell: how far its distance lies from the sensor's median, and the colour
// that shows it.

/** The smallest spread the tints are scaled to (mm), so a flat tare stays pale. */
const TINT_FLOOR_MM = 15;
/** Shorter than the median: warm; longer: cool. */
const WARM = "#F7A23B";
const COOL = "#4F9DE0";
/** How far a full tint goes from the panel colour towards warm or cool. */
const TINT_STRENGTH = 0.6;

/**
 * Each value's tint, −1..1: its distance from the median of the set values, over the largest
 * such distance (at least 15 mm). Values that are not set (NaN) get NaN.
 */
export function tintOf(values: ArrayLike<number>): number[] {
  const set = Array.from(values).filter(Number.isFinite).sort((a, b) => a - b);
  if (set.length === 0) return Array.from(values, () => Number.NaN);
  const mid = set.length >> 1;
  const median = set.length % 2 ? set[mid] : (set[mid - 1] + set[mid]) / 2;
  const spread = Math.max(TINT_FLOOR_MM, ...set.map((v) => Math.abs(v - median)));
  return Array.from(values, (v) =>
    Number.isFinite(v) ? Math.min(Math.max((v - median) / spread, -1), 1) : Number.NaN,
  );
}

function rgbOf(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace("#", "").substring(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** The fill of a cell with tint `t` over the panel colour `panel` ("#rrggbb"). */
export function tintColour(t: number, panel: string): string {
  const base = rgbOf(panel);
  const towards = rgbOf(t < 0 ? WARM : COOL);
  const k = TINT_STRENGTH * Math.min(Math.abs(t), 1);
  const [r, g, b] = base.map((c, i) => Math.round(c + (towards[i] - c) * k));
  return `rgb(${r}, ${g}, ${b})`;
}
