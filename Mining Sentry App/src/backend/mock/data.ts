// The stored data of the mock: 30 days of a belt, worked out from the number of each row
// whenever it is asked for, and the queries of the data page over it.

import type { DataColumn, DataFilter, DataPage, DataQuery, DataTab } from "../types";
import { N, localIso, localMs } from "./scene";

type Value = string | number | null;
type Row = Value[];

const DAY_S = 86_400;
const DAYS = 30;
const SECONDS = DAYS * DAY_S;
/** Rows of a page when the query names no limit, and the most of one, as the app's. */
const LIMIT_DEFAULT = 500;
const LIMIT_MAX = 1000;
/**
 * A view with a filter, or sorted by another column than the time, is worked out over at most
 * this many of its newest rows, and totals over at most this many rows spread over the view:
 * an approximation of the app's SQL, which goes over all of them.
 */
const SCAN_MAX = 20_000;
/** The mass of the material (t/m³). */
const DENSITY = 1.6;
const RECORDINGS_DIR = "C:\\MiningSentry\\data\\recordings";

/** The data ends when the mock starts, on a whole second. */
const END_MS = Math.floor(localMs() / 1000) * 1000;

// ---- Columns, as the app's catalogue lists them ----

function column(
  key: string, title: string, kind: DataColumn["kind"], measure: DataColumn["measure"], agg: DataColumn["agg"],
): DataColumn {
  return { key, title, kind, measure, agg };
}

const time = (key: string, title: string) => column(key, title, "time", "none", "none");
const text = (key: string, title: string) => column(key, title, "text", "none", "none");
const number = (key: string, title: string, measure: DataColumn["measure"], agg: DataColumn["agg"]) =>
  column(key, title, "number", measure, agg);

function minuteColumns(first: DataColumn): DataColumn[] {
  return [
    first,
    number("vol_m3", "Volume", "m3", "sum"),
    number("mass_t", "Mass", "t", "sum"),
    number("speed_mms", "Belt speed", "mms", "mean"),
    number("live_s", "Live s", "s", "sum"),
    number("centre_mm", "Centre", "mm", "mean"),
    number("wander_mm", "Wander", "mm", "max"),
    column("warn_s", "Warnings", "count", "s", "sum"),
  ];
}

/** The columns of `tab` in their order, for `n` sensors. */
export function mockColumns(tab: DataTab, n: number): DataColumn[] {
  switch (tab) {
    case "seconds":
      return [
        time("t", "Time"),
        number("vol_mm3", "Counted", "mm3", "sum"),
        number("load_mm3", "On belt", "mm3", "mean"),
        number("flow_mm3s", "Flow", "mm3s", "mean"),
        number("speed_mms", "Belt speed", "mms", "mean"),
        column("live", "Live", "flag", "none", "sum"),
        number("centre_mm", "Centre", "mm", "mean"),
        number("peak_mm", "Peak", "mm", "max"),
        number("mean_mm", "Mean", "mm", "mean"),
        number("occ_pct", "Occupied", "pct", "mean"),
        ...Array.from({ length: n }, (_, i) => i + 1).flatMap((k) => [
          number(`vol_s${k}`, `On belt S${k}`, "mm3", "mean"),
          number(`peak_s${k}`, `Peak S${k}`, "mm", "max"),
          column(`blocked_s${k}`, `Blocked S${k}`, "count", "none", "max"),
          number(`rate_s${k}`, `Rate S${k}`, "hz", "mean"),
        ]),
        column("warn", "Warnings", "text", "none", "count"),
      ];
    case "minutes":
      return minuteColumns(time("minute", "Minute"));
    case "hours":
      return minuteColumns(time("hour", "Hour"));
    case "days":
      return minuteColumns(time("day", "Day"));
    case "events":
      return [time("t", "Time"), text("kind", "Kind"), text("text", "Text")];
    case "warnings":
      return [
        time("began", "Began"),
        time("ended", "Ended"),
        number("duration_s", "Duration", "s", "max"),
        text("key", "Key"),
        text("text", "Text"),
      ];
    case "recordings":
      return [
        column("id", "Id", "count", "none", "none"),
        time("started", "Started"),
        time("stopped", "Stopped"),
        text("title", "Title"),
        column("frames", "Frames", "count", "none", "sum"),
        text("path", "File"),
      ];
  }
}

// ---- Rows ----

/** A figure between 0 and 1 that only depends on `seed` and `k`. */
function chance(seed: number, k: number): number {
  let h = Math.imul(seed ^ (k * 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}

/** Local time "2026-12-24 10:20:30", cut to `length`. */
function stored(ms: number, length = 19): string {
  return localIso(ms).replace("T", " ").substring(0, length);
}

const round = (x: number, dec: number) => Math.round(x * 10 ** dec) / 10 ** dec;

/** The belt stands still for the first two minutes of every third hour. */
function stopped(s: number): boolean {
  return s % (3 * 3600) < 120;
}

/** The keys of the warnings in force in second `s`, as the app joins them. */
function warnKeys(s: number): string {
  const keys: string[] = [];
  if (s % 5400 < 90) keys.push("dirty:3");
  if (s % 7200 >= 4000 && s % 7200 < 4040) keys.push("wander");
  if (stopped(s)) keys.push("no-speed");
  return keys.join(",");
}

function secondRow(i: number): Row {
  const ms = END_MS - (SECONDS - i) * 1000;
  // From the clock, so that what repeats stands at whole hours.
  const s = Math.floor(ms / 1000);
  // The first days were stored before there were figures on the belt and per sensor.
  const old = i < 3 * DAY_S;
  if (stopped(s)) {
    const sensors = Array.from({ length: N }, () => (old ? [null, null, null, null] : [0, 0, 0, 15])).flat();
    return [stored(ms), 0, old ? null : 0, 0, 0, 0, null, 0, 0, 0, ...sensors, old ? null : warnKeys(s)];
  }
  const swell = 1 + 0.12 * Math.sin(s / 400) + 0.08 * (chance(i, 1) - 0.5);
  const flow = 1.19e7 * swell;
  const load = 3.02e7 * swell;
  const peak = round(330 + 90 * chance(i, 2) * swell, 1);
  const sensors = Array.from({ length: N }, (_, k) =>
    old
      ? [null, null, null, null]
      : [
          Math.round(load * [0.28, 0.5, 0.22][k % 3]),
          round(peak * [0.45, 1, 0.38][k % 3], 1),
          k === 2 && s % 5400 < 90 ? 3 : 0,
          round(14.8 + 0.4 * chance(i, 10 + k), 2),
        ],
  ).flat();
  return [
    stored(ms),
    Math.round(flow),
    old ? null : Math.round(load),
    Math.round(flow),
    round(258 + 4 * chance(i, 3), 1),
    1,
    round(15 + 9 * Math.sin(s / 90) + 4 * (chance(i, 4) - 0.5), 1),
    peak,
    round(0.24 * peak, 1),
    round(29 + 3 * chance(i, 5), 2),
    ...sensors,
    old ? null : warnKeys(s),
  ];
}

interface MinuteFigures {
  vol: number;
  speed: number;
  live: number;
  centre: number | null;
  wander: number | null;
  warn: number;
}

function minuteFigures(ms: number): MinuteFigures {
  const m = Math.floor(ms / 60_000);
  if (stopped(m * 60)) return { vol: 0, speed: 0, live: 0, centre: null, wander: null, warn: 60 };
  const wander = m % 97 === 0 ? 55 + 20 * chance(m, 1) : 6 + 8 * chance(m, 1);
  return {
    vol: 0.714 * (1 + 0.12 * Math.sin(m / 7) + 0.05 * (chance(m, 2) - 0.5)),
    speed: 259 + 2 * chance(m, 3),
    live: 60,
    centre: 15 + 6 * Math.sin(m / 11),
    wander,
    warn: m % 97 === 0 ? 40 : m % 90 < 2 ? 45 : 0,
  };
}

/** The minutes from `from` up to `to` put together, as the hours and the days are. */
function minutesRow(name: string, from: number, to: number): Row {
  const minutes: MinuteFigures[] = [];
  for (let ms = from; ms < Math.min(to, END_MS); ms += 60_000) minutes.push(minuteFigures(ms));
  const seen = minutes.filter((m) => m.centre !== null);
  const sum = (of: (m: MinuteFigures) => number) => minutes.reduce((a, m) => a + of(m), 0);
  const vol = round(sum((m) => m.vol), 4);
  return [
    name,
    vol,
    round(vol * DENSITY, 4),
    minutes.length === 0 ? null : round(sum((m) => m.speed) / minutes.length, 1),
    sum((m) => m.live),
    seen.length === 0 ? null : round(seen.reduce((a, m) => a + m.centre!, 0) / seen.length, 1),
    seen.length === 0 ? null : round(Math.max(...seen.map((m) => m.wander!)), 1),
    sum((m) => m.warn),
  ];
}

const EVENTS: readonly [kind: string, text: string][] = [
  ["source", "COM3 · 921600"],
  ["tare", "tare saved → settings.json"],
  ["total", "Total reset"],
  ["recording", "recording started"],
  ["recording", "recording stopped"],
  ["settings", "Units: mm"],
  ["export", "exported data_minutes_20261201_20261202.csv"],
  ["sensor", "S2 set aside"],
];

const WARNINGS: readonly [key: string, text: string][] = [
  ["dirty:3", "WINDOW DIRTY OR STUCK LUMP  ·  S3 3 zones"],
  ["wander", "BELT WANDER  ·  55 mm to the right"],
  ["wobble", "BELT WOBBLE  ·  ±34 mm"],
  ["blocked:1", "S1 2 zones blocked"],
  ["no-speed", "BELT SPEED NOT SET  ·  nothing is counted"],
  ["no-data:2", "S2 NO DATA"],
  ["differs", "DIFFERS"],
];

/** The spans of the warnings, the oldest first; the last is still in force. */
function warningRow(i: number): Row {
  const k = WARNING_COUNT - 1 - i;
  const began = END_MS - warningAgo(i) * 1000;
  const [key, words] = WARNINGS[k % WARNINGS.length];
  const seconds = 20 + ((k * 137) % 600);
  if (k === 0) return [stored(began), null, warningAgo(i), key, words];
  return [stored(began), stored(began + seconds * 1000), seconds, key, words];
}

const EVENT_COUNT = 24;
const WARNING_COUNT = 40;
/** Seconds since each recording began, the oldest first. */
const RECORDED_AGO = [9 * DAY_S, 26 * 3600, 5400];

/** Closer together the newer they are, over the whole 30 days. */
const eventAgo = (i: number) => Math.round((EVENT_COUNT - 1 - i + 0.3) ** 2 * 4500);
const warningAgo = (i: number) => Math.round((WARNING_COUNT - 1 - i + 0.2) ** 2 * 1600);

function recordingRow(i: number): Row {
  const began = END_MS - RECORDED_AGO[i] * 1000;
  const seconds = 300 + 240 * i;
  const title = `tof_rec_${localIso(began).replace(/[-:]/g, "").replace("T", "_")}`;
  return [
    i + 1, stored(began), stored(began + seconds * 1000), title, seconds * 15 * N,
    `${RECORDINGS_DIR}\\${title}_frames.csv`,
  ];
}

/** The rows of a tab from the oldest on, and when each is or began. */
interface Table {
  count: number;
  at(i: number): number;
  row(i: number): Row;
}

/** The start of the minute, hour or day that `ms` lies in; other tabs go by the second. */
function unitStart(tab: DataTab, ms: number): number {
  const d = new Date(ms);
  if (tab === "minutes") d.setSeconds(0, 0);
  else if (tab === "hours") d.setMinutes(0, 0, 0);
  else if (tab === "days") d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function table(tab: DataTab, deleted: ReadonlySet<number>): Table {
  switch (tab) {
    case "seconds":
      return { count: SECONDS, at: (i) => END_MS - (SECONDS - i) * 1000, row: secondRow };
    case "minutes": {
      const count = SECONDS / 60;
      const at = (i: number) => unitStart("minutes", END_MS) - (count - i) * 60_000;
      return { count, at, row: (i) => minutesRow(stored(at(i), 16), at(i), at(i) + 60_000) };
    }
    case "hours": {
      const count = SECONDS / 3600;
      const at = (i: number) => unitStart("hours", END_MS) - (count - 1 - i) * 3_600_000;
      return { count, at, row: (i) => minutesRow(stored(at(i), 16), at(i), at(i) + 3_600_000) };
    }
    case "days": {
      const end = new Date(END_MS);
      const at = (i: number) => new Date(end.getFullYear(), end.getMonth(), end.getDate() - (DAYS - 1 - i)).getTime();
      return { count: DAYS, at, row: (i) => minutesRow(stored(at(i), 10), at(i), at(i + 1)) };
    }
    case "events":
      return {
        count: EVENT_COUNT,
        at: (i) => END_MS - eventAgo(i) * 1000,
        row: (i) => [stored(END_MS - eventAgo(i) * 1000), ...EVENTS[(EVENT_COUNT - 1 - i) % EVENTS.length]],
      };
    case "warnings":
      return { count: WARNING_COUNT, at: (i) => END_MS - warningAgo(i) * 1000, row: warningRow };
    case "recordings": {
      const kept = RECORDED_AGO.map((_, i) => i).filter((i) => !deleted.has(i + 1));
      return {
        count: kept.length,
        at: (i) => END_MS - RECORDED_AGO[kept[i]] * 1000,
        row: (i) => recordingRow(kept[i]),
      };
    }
  }
}

// ---- Queries ----

/** The rows of a view: how many, and any of them by its number. */
interface View {
  columns: DataColumn[];
  count: number;
  row(i: number): Row;
}

/** The first of `t`'s rows that is not before `ms`. */
function firstFrom(t: Table, ms: number): number {
  let lo = 0;
  let hi = t.count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t.at(mid) < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function indexOf(columns: DataColumn[], key: string, tab: DataTab): number {
  const i = columns.findIndex((c) => c.key === key);
  if (i < 0) throw `no column "${key}" on tab "${tab}"`;
  return i;
}

function passes(value: Value, f: DataFilter): boolean {
  if (value === null) return false;
  switch (f.op) {
    case "min":
      return value >= (f.value as number | string);
    case "max":
      return value <= (f.value as number | string);
    case "contains":
      return String(value).toLowerCase().includes(String(f.value).toLowerCase());
    case "in":
      return (f.value as Value[]).includes(value);
  }
}

/** Blanks come first, as in SQL. */
function compare(a: Value, b: Value): number {
  if (a === null || b === null) return Number(a !== null) - Number(b !== null);
  return a < b ? -1 : a > b ? 1 : 0;
}

function view(q: DataQuery, deleted: ReadonlySet<number>): View {
  const columns = mockColumns(q.tab, N);
  const t = table(q.tab, deleted);
  if (q.from && q.to && q.to < q.from) throw `to is before from: ${q.to} < ${q.from}`;
  // A minute, hour or day that an end of the range lies in is in the range.
  const lo = q.from ? firstFrom(t, unitStart(q.tab, new Date(q.from).getTime())) : 0;
  const hi = q.to ? firstFrom(t, new Date(q.to).getTime()) : t.count;
  const filters = (q.filters ?? []).map((f) => ({ f, i: indexOf(columns, f.column, q.tab) }));
  const [key, direction] = q.sort ?? [columns[0].key, "asc"];
  const by = indexOf(columns, key, q.tab);
  const down = direction === "desc";
  const byTime = by === columns.findIndex((c) => c.kind === "time");
  if (filters.length === 0 && byTime) {
    return { columns, count: hi - lo, row: (i) => t.row(down ? hi - 1 - i : lo + i) };
  }
  const rows: Row[] = [];
  for (let i = Math.max(lo, hi - SCAN_MAX); i < hi; i++) {
    const row = t.row(i);
    if (filters.every(({ f, i: at }) => passes(row[at], f))) rows.push(row);
  }
  rows.sort((a, b) => (down ? -1 : 1) * (compare(a[by], b[by]) || compare(a[0], b[0])));
  return { columns, count: rows.length, row: (i) => rows[i] };
}

const NONE: ReadonlySet<number> = new Set();

/** A page of the view of `q`, without the recordings `deleted`. */
export function mockQuery(q: DataQuery, deleted: ReadonlySet<number> = NONE): DataPage {
  const v = view(q, deleted);
  const from = q.offset ?? 0;
  const limit = Math.min(Math.max(q.limit ?? LIMIT_DEFAULT, 1), LIMIT_MAX);
  const count = Math.max(0, Math.min(limit, v.count - from));
  return { columns: v.columns, rows: Array.from({ length: count }, (_, i) => v.row(from + i)) };
}

export function mockCount(q: DataQuery, deleted: ReadonlySet<number> = NONE): number {
  return view(q, deleted).count;
}

export function mockTotals(q: DataQuery, deleted: ReadonlySet<number> = NONE): Row {
  const v = view(q, deleted);
  const step = Math.max(1, Math.ceil(v.count / SCAN_MAX));
  const rows: Row[] = [];
  for (let i = 0; i < v.count; i += step) rows.push(v.row(i));
  return v.columns.map((c, i) => {
    const values = rows.map((r) => r[i]).filter((x) => x !== null && x !== "");
    if (c.agg === "none") return null;
    if (c.agg === "count") return values.length * step;
    if (values.length === 0) return null;
    const figures = values as number[];
    if (c.agg === "max") return figures.reduce((a, b) => Math.max(a, b));
    const sum = figures.reduce((a, b) => a + b, 0);
    return c.agg === "sum" ? sum * step : sum / figures.length;
  });
}
