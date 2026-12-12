// The height palettes, as the viewer defines them: colour stops joined linearly in RGB.

export type PaletteName = "THERMAL" | "CLASSIC";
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
};

function hexRgb(hex: string): Rgb {
  const v = parseInt(hex.substring(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** The colour of palette `name` at `t` (clamped to 0..1), components 0..255. */
export function colorAt(name: PaletteName, t: number): Rgb {
  const stops = PALETTES[name];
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

/** A palette colour darkened just enough to read as text: luminance at most 0.55. */
export function readable([r, g, b]: Rgb): Rgb {
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const k = lum > 0 ? Math.min(1, 0.55 / lum) : 1;
  return [r * k, g * k, b * k];
}
