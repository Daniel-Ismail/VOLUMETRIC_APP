// Which columns of the data grid are shown: the choice kept per tab, and their widths.

import type { DataColumn, DataTab } from "../../backend/types";
import type { Unit } from "../../lib/units";
import { isFigure } from "./cells";

/** The tabs in their order. */
export const TABS: readonly { key: DataTab; label: string }[] = [
  { key: "seconds", label: "Seconds" },
  { key: "minutes", label: "Minutes" },
  { key: "hours", label: "Hours" },
  { key: "days", label: "Days" },
  { key: "events", label: "Events" },
  { key: "warnings", label: "Warnings" },
  { key: "recordings", label: "Recordings" },
];

/** The time column of each tab: it stands first, stays in view and cannot be hidden. */
export const TIME_KEY: Readonly<Record<DataTab, string>> = {
  seconds: "t",
  minutes: "minute",
  hours: "hour",
  days: "day",
  events: "t",
  warnings: "began",
  recordings: "started",
};

/** Hidden until the picker shows them: the number of a recording says nothing to a reader. */
const HIDDEN_AT_FIRST: Partial<Record<DataTab, string>> = { recordings: "id" };

/** The keys of the columns picked on each tab; a tab without a choice shows its usual ones. */
export type Picked = Partial<Record<DataTab, string[]>>;

/** Where the picked columns are kept. */
const PICKED_KEY = "data.columns.v1";

export function loadPicked(): Picked {
  const picked: Picked = {};
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PICKED_KEY) ?? "null");
    if (typeof saved !== "object" || saved === null) return picked;
    for (const { key } of TABS) {
      const keys = (saved as Record<string, unknown>)[key];
      if (Array.isArray(keys)) picked[key] = keys.filter((k) => typeof k === "string");
    }
  } catch {
    // Not JSON, or the storage is blocked: the usual columns stand.
  }
  return picked;
}

export function savePicked(picked: Picked): void {
  try {
    localStorage.setItem(PICKED_KEY, JSON.stringify(picked));
  } catch {
    // A full or blocked storage only costs the choice at the next start.
  }
}

/** The keys of the columns shown, the time first and the others in the tab's order. */
export function visibleKeys(tab: DataTab, columns: readonly DataColumn[], picked: Picked): string[] {
  const time = TIME_KEY[tab];
  const chosen = picked[tab];
  const others = columns
    .map((c) => c.key)
    .filter((key) => key !== time && (chosen ? chosen.includes(key) : key !== HIDDEN_AT_FIRST[tab]));
  return columns.some((c) => c.key === time) ? [time, ...others] : others;
}

/** Widths of the columns that hold texts (px), by key. */
const TEXT_WIDTHS: Readonly<Record<string, number>> = { kind: 144, key: 144, title: 256, path: 520, text: 480, warn: 280 };
/** Room for "2026-12-24 10:20:30". */
const TIME_WIDTH = 184;
const FIGURE_WIDTH = 112;
/** Room for the total of a month's volume, "30844800.00"; in cubic inches it has more digits. */
const VOLUME_WIDTH = 144;
const VOLUME_WIDTH_IN = 176;

/** The width of a column under its title (px): the grid spreads what is left over. */
export function columnWidth(column: DataColumn, title: string, unit: Unit): number {
  if (column.kind === "time") return TIME_WIDTH;
  if (column.kind === "text") return TEXT_WIDTHS[column.key] ?? 240;
  const volume = column.measure === "mm3" || column.measure === "m3";
  const least = volume ? (unit === "in" ? VOLUME_WIDTH_IN : VOLUME_WIDTH) : isFigure(column) ? FIGURE_WIDTH : 96;
  // The title at 7 px a character with its margin, the arrow of the sort and the filter button.
  return Math.max(least, title.length * 7 + 60);
}
