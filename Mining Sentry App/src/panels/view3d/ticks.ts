// The ticks of the 3D axes: whole multiples of a step in mm, written in the display unit.

import { ulen, type Unit } from "../../lib/units";

/** The steps between ticks on the floor and up the height (mm); the floor's grid has 100 mm. */
export const FLOOR_STEP_MM = 200;
export const HEIGHT_STEP_MM = 100;

/** The multiples of `step_mm` within `lo_mm`..`hi_mm`, both ends included. */
export function axisTicks(lo_mm: number, hi_mm: number, step_mm: number): number[] {
  const out: number[] = [];
  // Adding 0 turns −0 into 0.
  for (let i = Math.ceil(lo_mm / step_mm); i * step_mm <= hi_mm; i++) out.push(i * step_mm + 0);
  return out;
}

/** A tick's label: the length in `unit`, without the unit's name. */
export function tickLabel(mm: number, unit: Unit): string {
  return ulen(mm, unit);
}

/** The multiples of the tick step that labels may stand at. */
const LABEL_EVERY = [1, 2, 5, 10, 20, 50];

/** The step of the labels: the smallest round multiple of `step_mm` that is at least `room_mm`. */
export function labelStep(step_mm: number, room_mm: number): number {
  const every = LABEL_EVERY.find((k) => k * step_mm >= room_mm) ?? LABEL_EVERY[LABEL_EVERY.length - 1];
  return every * step_mm;
}
