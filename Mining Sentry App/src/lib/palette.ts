// The height palettes: THERMAL and CLASSIC as the viewer defines them and BLUE for the light
// theme, colour stops joined linearly in RGB; and the AUTO top of the colour range.

import type { ResolvedTheme } from "../state/store";
import { contrastRatio } from "./contrast";
import { TOKENS } from "./theme";
import { UNITS, type Unit } from "./units";

export type PaletteName = "THERMAL" | "CLASSIC" | "BLUE";
/** The palette setting: a palette, or AUTO, which follows the theme. */
export type PaletteSetting = PaletteName | "AUTO";
export type Rgb = [r: number, g: number, b: number];

/** The colour stops of each palette, in order: position 0..1 and colour. */
export const PALETTES: Readonly<Record<PaletteName, readonly (readonly [number, string])[]>> = {
  THERMAL: [
    [0.0, "#0b0b24"],
    [0.1, "#271064"],
    [0.25, "#6a0f8e"],
    [0.42, "#b61f75"],
    [0.58, "#e5452f"],
    [0.73, "#f98c0a"],
    [0.87, "#fbcf2a"],
    [1.0, "#fff6c8"],
  ],
  CLASSIC: [
    [0.0, "#dce4ee"],
    [0.03, "#a9c2ea"],
    [0.14, "#2f6fe4"],
    [0.34, "#00b5c8"],
    [0.54, "#37cc72"],
    [0.72, "#f1d23a"],
    [0.86, "#f38a2e"],
    [1.0, "#de3a3e"],
  ],
  BLUE: [
    [0.0, "#dfe7f3"],
    [1 / 7, "#9fb6d8"],
    [2 / 7, "#6f90c3"],
    [3 / 7, "#4a6fb0"],
    [4 / 7, "#2f559c"],
    [5 / 7, "#1f4087"],
    [6 / 7, "#162e6b"],
    [1.0, "#0e1f4d"],
  ],
};

/** The choices of the palette setting, in the order the palette button takes them. */
export const PALETTE_ORDER: PaletteSetting[] = ["THERMAL", "CLASSIC", "BLUE", "AUTO"];

/** The palette settings as the menus name them. */
export const PALETTE_NAMES: Readonly<Record<PaletteSetting, string>> = {
  THERMAL: "THERMAL",
  CLASSIC: "CLASSIC",
  BLUE: "BLUE",
  AUTO: "Auto (by theme)",
};

/** The palette to draw with on a dark or a light theme: AUTO is THERMAL on dark, BLUE on light. */
export function resolvePalette(setting: PaletteSetting, dark: boolean): PaletteName {
  if (setting !== "AUTO") return setting;
  return dark ? "THERMAL" : "BLUE";
}

function hexRgb(hex: string): Rgb {
  const v = parseInt(hex.substring(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** The colour stops of palette `name`. */
export function paletteStops(name: PaletteName): readonly (readonly [number, string])[] {
  return PALETTES[name];
}

/** The colour of palette `name` at `t` (clamped to 0..1), components 0..255. */
export function colorAt(name: PaletteName, t: number): Rgb {
  const stops = paletteStops(name);
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  let i = 1;
  while (i < stops.length - 1 && stops[i][0] < x) i++;
  const [t0, c0] = stops[i - 1];
  const [t1, c1] = stops[i];
  const a = hexRgb(c0);
  const b = hexRgb(c1);
  const k = t1 > t0 ? (x - t0) / (t1 - t0) : 0;
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/** The contrast large text needs on its background. */
const LARGE_TEXT_CONTRAST = 3;
/** How many steps lead from a palette colour to the ink. */
const INK_STEPS = 50;

/** A colour as "#rrggbb". */
export function rgbHex(rgb: Rgb): string {
  return `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * A palette colour that reads as a large figure on a tile (its face is `chrome`) in `theme`:
 * itself when it does already, else mixed with the theme's ink just enough.
 */
export function readable(colour: Rgb, theme: ResolvedTheme): Rgb {
  const { chrome: face, ink } = TOKENS[theme];
  const towards = hexRgb(ink);
  let out = colour;
  for (let i = 1; i <= INK_STEPS && contrastRatio(rgbHex(out), face) < LARGE_TEXT_CONTRAST; i++) {
    const k = i / INK_STEPS;
    out = colour.map((v, c) => v + (towards[c] - v) * k) as Rgb;
  }
  return out;
}

/** The round mantissas of the colour range's AUTO top. */
const NICE = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

/** The smallest of 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10 × 10^k at or above `v`. */
export function niceUp(v: number): number {
  const x = Math.max(v, 1e-9);
  const k = 10 ** Math.floor(Math.log10(x));
  const m = NICE.find((n) => n * k >= x * 0.9999) ?? 10;
  // 3 × 0.1 is 0.30000000000000004 in floating point; twelve significant digits give the
  // round number itself.
  return Number((m * k).toPrecision(12));
}

/** How long a peak is remembered (s). */
const PEAK_MEMORY_S = 3;
/** The top shrinks only this long after its last change (s). */
const SHRINK_AFTER_S = 2;
/** It shrinks only when the wanted top is below this share of the current one. */
const SHRINK_BELOW = 0.6;
/** The lowest AUTO top above FROM (mm). */
const MIN_SPAN_MM = 30;

/**
 * The AUTO top of the colour range: it follows the tallest object of the last 3 s in round
 * numbers of the display unit, grows at once and shrinks only after 2 s.
 */
export class AutoRange {
  private peaks: [t: number, mm: number][] = [];
  private top = Number.NaN;
  private changed = -Infinity;

  /** The top (mm) for the peak `peakMm` seen at `now` (s), FROM `loMm` and the display unit. */
  update(peakMm: number, now: number, loMm: number, unit: Unit): number {
    this.peaks.push([now, Number.isFinite(peakMm) ? peakMm : 0]);
    while (this.peaks.length > 0 && now - this.peaks[0][0] > PEAK_MEMORY_S) this.peaks.shift();
    const peak = Math.max(...this.peaks.map(([, mm]) => mm));
    const f = UNITS[unit].f;
    const want = niceUp(Math.max(peak * 1.1, loMm + MIN_SPAN_MM) / f) * f;
    const cur = this.top;
    if (
      Number.isNaN(cur) ||
      want > cur ||
      (want < SHRINK_BELOW * cur && now - this.changed > SHRINK_AFTER_S)
    ) {
      this.changed = now;
      this.top = Math.max(want, loMm + 1);
    }
    return this.top;
  }

  /** Forgets the peaks; the next update starts from `top` (mm), or from nothing. */
  reset(top = Number.NaN) {
    this.peaks = [];
    this.top = top;
    this.changed = -Infinity;
  }
}
