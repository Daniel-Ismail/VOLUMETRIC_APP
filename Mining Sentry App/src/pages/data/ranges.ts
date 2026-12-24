// The time ranges of the data page and the bounds each one asks the database for.

import type { DataTab } from "../../backend/types";

/**
 * How long a row may take into the database (s): its time lies within the second it is made
 * in (1 s), the store writes once a second (1 s), and a slow USB stick takes its time.
 */
const STORE_LAG_S = 5;

export type RangeKey = "today" | "yesterday" | "24h" | "7d" | "30d" | "all" | "custom";

export const RANGES: { key: RangeKey; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "24h", label: "Last 24 h" },
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "all", label: "All" },
  { key: "custom", label: "Custom" },
];

/** Local times "YYYY-MM-DDTHH:MM:SS": `from` inclusive, `to` exclusive, open where not given. */
export interface Bounds {
  from?: string;
  to?: string;
}

/** `d` on the local clock as a query writes it. */
export function localText(d: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const day = `${String(d.getFullYear()).padStart(4, "0")}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  return `${day}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/** The start of the local day `days` after the day of `now`. */
function midnight(now: Date, days: number): string {
  return localText(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
}

/** The local time `days` before `now`, at the same time of the day. */
function daysBefore(now: Date, days: number): string {
  const d = new Date(now);
  d.setDate(d.getDate() - days);
  return localText(d);
}

/** A date field gives no seconds when they are 0; an empty one is no bound. */
function typed(text: string | undefined): string | undefined {
  if (!text) return undefined;
  return text.length === "YYYY-MM-DDTHH:MM".length ? `${text}:00` : text;
}

/** The bounds of a range at `now`; those of "custom" are the given ones. */
export function rangeBounds(key: RangeKey, now: Date, custom: Bounds = {}): Bounds {
  switch (key) {
    case "today":
      return { from: midnight(now, 0), to: midnight(now, 1) };
    case "yesterday":
      return { from: midnight(now, -1), to: midnight(now, 0) };
    case "24h":
      return { from: localText(new Date(now.getTime() - 86_400_000)) };
    case "7d":
      return { from: daysBefore(now, 7) };
    case "30d":
      return { from: daysBefore(now, 30) };
    case "all":
      return {};
    case "custom":
      return { from: typed(custom.from), to: typed(custom.to) };
  }
}

/** The tabs made of minutes, whose rows are written when the minute is over. */
const OF_MINUTES: ReadonlySet<DataTab> = new Set<DataTab>(["minutes", "hours", "days"]);

/**
 * The view of `query` with only the rows sure to be stored at `now`: one that came in later
 * would move the pages of a view with the newest first. A range that ends where it starts, or
 * before, is an empty view.
 */
export function upToNow<Q extends Bounds & { tab: DataTab }>(query: Q, now: Date): Q {
  const stored = localText(new Date(now.getTime() - STORE_LAG_S * 1000));
  // `to` is exclusive: at the start of a minute the one before is the last.
  const cap = OF_MINUTES.has(query.tab) ? `${stored.substring(0, 17)}00` : stored;
  const to = query.to !== undefined && query.to <= cap ? query.to : cap;
  if (query.from !== undefined && query.from >= to) {
    // Nothing lies in it. The database takes the minute, hour or day an end lies in as a whole;
    // midnight is the start of each, so that between it and itself there is no row on any tab.
    const midnight = `${query.from.substring(0, 10)}T00:00:00`;
    return { ...query, from: midnight, to: midnight };
  }
  return { ...query, to };
}
