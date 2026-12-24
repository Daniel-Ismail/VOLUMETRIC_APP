// Display units: everything is measured in mm, mm² and mm³; only what is shown or typed
// changes with the display unit. The texts match the viewer digit for digit.

import { fmtCompact, fmtFixed, fmtGeneral, fmtPlain, fmtSig, withSeparators } from "./format";
import type { Settings } from "../backend/types";

export type Unit = Settings["units"];
export type TimeBase = Settings["time_base"];

/** What a display unit means for every quantity on the screen. */
export interface UnitSpec {
  /** mm per unit. */
  f: number;
  /** Decimals of a length. */
  dec: number;
  /** Area: name, mm² per unit, decimals. */
  area: readonly [string, number, number];
  /** Volume: name, mm³ per unit, decimals. */
  vol: readonly [string, number, number];
  /** Material density: name, kg/m³ per unit. */
  dens: readonly [string, number];
  /** Mass: name, kg per unit. */
  mass: readonly [string, number];
}

const METRIC = { dens: ["t/m³", 1000], mass: ["t", 1000] } as const;
const IMPERIAL = { dens: ["lb/ft³", 16.01846337], mass: ["ton", 907.18474] } as const; // short ton

export const UNITS: Readonly<Record<Unit, UnitSpec>> = {
  mm: { f: 1, dec: 0, area: ["cm²", 1e2, 0], vol: ["L", 1e6, 2], ...METRIC },
  cm: { f: 10, dec: 1, area: ["cm²", 1e2, 0], vol: ["L", 1e6, 2], ...METRIC },
  m: { f: 1000, dec: 3, area: ["m²", 1e6, 4], vol: ["m³", 1e9, 4], ...METRIC },
  in: { f: 25.4, dec: 2, area: ["in²", 645.16, 1], vol: ["in³", 16387.064, 0], ...IMPERIAL },
  ft: { f: 304.8, dec: 3, area: ["ft²", 92903.04, 3], vol: ["ft³", 28316846.592, 3], ...IMPERIAL },
};

/** The units in the order the unit button cycles through them. */
export const UNIT_ORDER: readonly Unit[] = ["mm", "cm", "m", "in", "ft"];

/** Seconds per time base of speeds and flows. */
export const TBASE: Readonly<Record<TimeBase, number>> = { min: 60, h: 3600 };

/** mm -> length in the unit, with the unit's decimals unless `dec` is given; no separators. */
export function ulen(mm: number, unit: Unit, dec?: number): string {
  const u = UNITS[unit];
  return fmtFixed(mm / u.f, dec ?? u.dec);
}

/** mm³ -> volume in the unit's volume, with its decimals and thousands separators. */
export function uvol(mm3: number, unit: Unit): string {
  const [, per, dec] = UNITS[unit].vol;
  return withSeparators(fmtFixed(mm3 / per, dec));
}

/** A length in the unit as a text box shows it: five significant digits (`.5g`). */
export function fmtIn(mm: number, unit: Unit): string {
  return fmtGeneral(mm / UNITS[unit].f, 5);
}

/** mm³/s -> volume per time base in the unit's volume ("1,974", "936k"). */
export function uflow(mm3s: number, unit: Unit, tb: TimeBase): string {
  return fmtCompact((mm3s * TBASE[tb]) / UNITS[unit].vol[1], 4);
}

/** A density is set when it is finite and positive; without one there are no mass figures. */
function hasDensity(density: number | null): density is number {
  return density !== null && Number.isFinite(density) && density > 0;
}

/** mm³/s -> mass per time base in the unit's mass (t or short ton); "" without a density. */
export function umassRate(mm3s: number, density: number | null, unit: Unit, tb: TimeBase): string {
  if (!hasDensity(density)) return "";
  return fmtSig((mm3s * 1e-9 * density * TBASE[tb]) / UNITS[unit].mass[1], 4);
}

/** mm³ -> mass in the unit's mass (t or short ton); "" without a density. */
export function umass(mm3: number, density: number | null, unit: Unit): string {
  if (!hasDensity(density)) return "";
  return fmtSig((mm3 * 1e-9 * density) / UNITS[unit].mass[1], 4);
}

/** kg -> mass in the unit's mass (t or short ton). */
export function umassKg(kg: number, unit: Unit): string {
  return fmtSig(kg / UNITS[unit].mass[1], 4);
}

/** A belt speed in the display unit per time base, as every place writes it; "" when not set. */
export function speedText(mms: number, unit: Unit, tb: TimeBase): string {
  return mms > 0 ? fmtPlain((mms * TBASE[tb]) / UNITS[unit].f, 5) : "";
}

/** The unit of belt speeds, e.g. "m/min". */
export function speedLabel(unit: Unit, tb: TimeBase): string {
  return `${unit}/${tb}`;
}

/** The unit of flows, e.g. "m³/h". */
export function flowLabel(unit: Unit, tb: TimeBase): string {
  return `${UNITS[unit].vol[0]}/${tb}`;
}

/** The unit of mass flows, e.g. "t/h". */
export function massLabel(unit: Unit, tb: TimeBase): string {
  return `${UNITS[unit].mass[0]}/${tb}`;
}

/** The unit of the material density, e.g. "t/m³". */
export function densLabel(unit: Unit): string {
  return UNITS[unit].dens[0];
}

/** A typed belt speed in the unit per time base -> mm/s. */
export function fromDisplaySpeed(value: number, unit: Unit, tb: TimeBase): number {
  return (value * UNITS[unit].f) / TBASE[tb];
}

/** A typed length in the unit -> mm. */
export function fromDisplayLength(value: number, unit: Unit): number {
  return value * UNITS[unit].f;
}
