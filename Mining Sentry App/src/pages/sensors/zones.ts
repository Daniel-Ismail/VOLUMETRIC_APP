// The zones of a sensor's map: their colours, their texts and the zone under a point.

import { colorAt, rgbHex, type PaletteName } from "../../lib/palette";
import { ulen, type Unit } from "../../lib/units";

/** The colour ("#rrggbb") of a zone of `value` over `lo`..`hi` in `palette`; null for a zone without a value. */
export function zoneFill(value: number, lo: number, hi: number, palette: PaletteName): string | null {
  if (!Number.isFinite(value)) return null;
  return rgbHex(colorAt(palette, (value - lo) / Math.max(hi - lo, 1e-9)));
}

/** The zone (row by row) at `x`, `y` in a map `size` wide and high; null beside it. */
export function zoneAt(x: number, y: number, size: number, res: number): number | null {
  const col = Math.floor((x / size) * res);
  const row = Math.floor((y / size) * res);
  return row >= 0 && row < res && col >= 0 && col < res ? row * res + col : null;
}

/** "3,2: 152 mm": the row and the column of zone `z`, counted from 1, and its value (mm) in `unit`. */
export function zoneText(z: number, value: number, res: number, unit: Unit): string {
  const text = Number.isFinite(value) ? `${ulen(value, unit)} ${unit}` : "—";
  return `${Math.floor(z / res) + 1},${(z % res) + 1}: ${text}`;
}

/** A distance as written in its cell, in whole mm: "0" where nothing was read, a dash for no mean. */
export function zoneMm(value: number): string {
  return Number.isFinite(value) ? String(Math.max(Math.round(value), 0)) : "—";
}
