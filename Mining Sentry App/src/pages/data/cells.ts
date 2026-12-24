// The texts of the data grid: stored values and column titles in the display units.

import type { DataColumn } from "../../backend/types";
import { fmtFixed, fmtPlain, fmtSig } from "../../lib/format";
import {
  TBASE, UNITS, flowLabel, speedLabel, ulen, umassKg, uvol, type TimeBase, type Unit,
} from "../../lib/units";

export type Value = string | number | null;
export type Row = Value[];

/** The column of a second's warnings: the keys in force, joined by ",". */
export const WARN_KEY = "warn";

/** The short text of each warning key that does not read as one. */
const WARN_WORDS: Readonly<Record<string, string>> = {
  dirty: "window dirty",
  "no-data": "no data",
  "no-speed": "no speed",
};

/** The short texts of joined warning keys: "dirty:3,no-speed" is "window dirty S3, no speed". */
export function warnText(keys: string): string {
  return keys
    .split(",")
    .map((key) => {
      const [word, sensor] = key.split(":");
      const text = WARN_WORDS[word] ?? word;
      return sensor === undefined ? text : `${text} S${sensor}`.trimStart();
    })
    .join(", ");
}

/** A number text without its thousands separators, so that it sorts and pastes as a number. */
function plain(text: string): string {
  return text.replaceAll(",", "");
}

/** A stored value as the grid shows it, figures as plain numbers; "" when there is none. */
export function formatCell(value: Value, column: DataColumn, unit: Unit, tb: TimeBase): string {
  if (value === null) return "";
  if (typeof value === "string") return column.key === WARN_KEY ? warnText(value) : value;
  if (column.kind === "flag") return value !== 0 ? "yes" : "no";
  switch (column.measure) {
    case "mm3":
      return plain(uvol(value, unit));
    case "mm3s":
      // The digits of the flow on the Live page, without its k and M.
      return plain(fmtSig((value * TBASE[tb]) / UNITS[unit].vol[1], 4));
    case "m3":
      return plain(uvol(value * 1e9, unit));
    case "t":
      return plain(umassKg(value * 1000, unit));
    case "mms":
      return fmtPlain((value * TBASE[tb]) / UNITS[unit].f, 5);
    case "mm":
      return ulen(value, unit);
    case "pct":
    case "hz":
      return fmtFixed(value, 1);
    case "s":
      return fmtFixed(value, 0);
    case "none":
      return column.kind === "count" ? fmtFixed(value, 0) : String(value);
  }
}

/** A column's total: like its cells, but the total of a flag or of a text is a count. */
export function formatTotal(value: Value, column: DataColumn, unit: Unit, tb: TimeBase): string {
  if (typeof value === "number" && (column.kind === "flag" || column.kind === "text")) return fmtFixed(value, 0);
  return formatCell(value, column, unit, tb);
}

/** The title of a column with the unit its cells are shown in: "Peak (mm)". */
export function columnTitle(column: DataColumn, unit: Unit, tb: TimeBase): string {
  const name = unitName(column, unit, tb);
  if (name === "") return column.title;
  // The catalogue's "Live s" has its unit in the title.
  const title = column.measure === "s" ? column.title.replace(/ s$/, "") : column.title;
  return `${title} (${name})`;
}

function unitName(column: DataColumn, unit: Unit, tb: TimeBase): string {
  switch (column.measure) {
    case "mm3":
    case "m3":
      return UNITS[unit].vol[0];
    case "mm3s":
      return flowLabel(unit, tb);
    case "t":
      return UNITS[unit].mass[0];
    case "mms":
      return speedLabel(unit, tb);
    case "mm":
      return unit;
    case "pct":
      return "%";
    case "s":
      return "s";
    case "hz":
      return "Hz";
    case "none":
      return "";
  }
}

/** Figures stand at the right of their column, texts and times at the left. */
export function isFigure(column: DataColumn): boolean {
  return column.kind === "number" || column.kind === "count";
}
