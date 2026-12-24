// The filters of the data grid: what each column offers, the typed numbers in the stored
// units, and the texts of the filters in force.

import type { DataColumn, DataFilter, EventHead } from "../../backend/types";
import { fmtPlain } from "../../lib/format";
import { TBASE, UNITS, fromDisplayLength, fromDisplaySpeed, type TimeBase, type Unit } from "../../lib/units";
import { WARN_KEY, columnTitle, isFigure, warnText } from "./cells";

/** Significant digits of a filter's number in its box and its chip. */
const DIGITS = 6;

const EVENT_KINDS: readonly EventHead["kind"][] = [
  "tare", "total", "source", "recording", "settings", "export", "sensor",
];

/** The keys of the warnings, and whether a key can carry the number of a sensor (":3"). */
const WARNING_KEYS: readonly [key: string, numbered: boolean][] = [
  ["no-data", true],
  ["blocked", true],
  ["dirty", true],
  ["wander", false],
  ["wobble", false],
  ["differs", false],
  ["no-speed", false],
];
/** The highest sensor number a warning key is looked for with. */
const SENSORS_MAX = 8;

/** A value to pick, and the stored values it stands for. */
export interface Choice {
  label: string;
  values: (string | number)[];
}

/** The values a column is picked by; null when it is filtered by figures or by text. */
export function choicesOf(column: DataColumn): Choice[] | null {
  if (column.kind === "flag") return [{ label: "yes", values: [1] }, { label: "no", values: [0] }];
  if (column.key === "kind") return EVENT_KINDS.map((kind) => ({ label: kind, values: [kind] }));
  if (column.key === "key") {
    return WARNING_KEYS.map(([key, numbered]) => ({
      label: key,
      values: numbered ? [key, ...Array.from({ length: SENSORS_MAX }, (_, i) => `${key}:${i + 1}`)] : [key],
    }));
  }
  return null;
}

/** Whether the "in" filter among `filters` takes the choice. */
export function isChosen(choice: Choice, filters: readonly DataFilter[]): boolean {
  return filters.some((f) => f.op === "in" && Array.isArray(f.value) && f.value.includes(choice.values[0]));
}

/** The stored amount of one display unit of the column. */
function perUnit(column: DataColumn, unit: Unit, tb: TimeBase): number {
  switch (column.measure) {
    case "mm3":
      return UNITS[unit].vol[1];
    case "mm3s":
      return UNITS[unit].vol[1] / TBASE[tb];
    case "m3":
      return UNITS[unit].vol[1] / 1e9;
    case "t":
      return UNITS[unit].mass[1] / 1000;
    case "mms":
      return fromDisplaySpeed(1, unit, tb);
    case "mm":
      return fromDisplayLength(1, unit);
    default:
      return 1;
  }
}

/** A number typed in the display unit, in the stored one. */
export function storedNumber(value: number, column: DataColumn, unit: Unit, tb: TimeBase): number {
  // The conversions of lib/units.ts multiply before they divide, which keeps 120 m/min at 2000 mm/s.
  if (column.measure === "mms") return fromDisplaySpeed(value, unit, tb);
  if (column.measure === "mm3s") return (value * UNITS[unit].vol[1]) / TBASE[tb];
  return value * perUnit(column, unit, tb);
}

/** A stored number in the display unit. */
export function displayNumber(value: number, column: DataColumn, unit: Unit, tb: TimeBase): number {
  return value / perUnit(column, unit, tb);
}

/** A filter's number as its box shows it. */
export function numberText(value: unknown, column: DataColumn, unit: Unit, tb: TimeBase): string {
  return typeof value === "number" ? fmtPlain(displayNumber(value, column, unit, tb), DIGITS) : "";
}

/** What to look for in the joined warning keys when `text` is typed as the grid shows them. */
export function warnNeedle(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/window( dirty)?/, "dirty")
    .replace(/no (data|speed)/, "no-$1")
    .replace(/\s*\bs(\d)/, ":$1");
}

/** The text of a "contains" filter as it was typed. */
export function containsText(value: unknown, column: DataColumn): string {
  const text = typeof value === "string" ? value : "";
  return column.key === WARN_KEY ? warnText(text) : text;
}

/** A filter in words, for its chip. */
export function filterText(filter: DataFilter, column: DataColumn, unit: Unit, tb: TimeBase): string {
  const title = columnTitle(column, unit, tb);
  switch (filter.op) {
    case "min":
      return `${title} ≥ ${numberText(filter.value, column, unit, tb)}`;
    case "max":
      return `${title} ≤ ${numberText(filter.value, column, unit, tb)}`;
    case "contains":
      return `${title} contains “${containsText(filter.value, column)}”`;
    case "in": {
      const chosen = (choicesOf(column) ?? []).filter((c) => isChosen(c, [filter]));
      return `${title}: ${chosen.map((c) => c.label).join(", ")}`;
    }
  }
}

/** How a column is filtered. */
export function filterForm(column: DataColumn): "range" | "choices" | "text" {
  if (choicesOf(column) !== null) return "choices";
  return isFigure(column) ? "range" : "text";
}
