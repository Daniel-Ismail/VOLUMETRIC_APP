import type { DataTab } from "../types";
import { mockColumns, mockCount, mockQuery, mockTotals } from "./data";

const TABS: DataTab[] = ["seconds", "minutes", "hours", "days", "events", "warnings", "recordings"];

test("the mock serves every tab", () => {
  expect(mockCount({ tab: "seconds" })).toBe(2_592_000);
  expect(mockCount({ tab: "minutes" })).toBe(43_200);
  const hours = mockQuery({ tab: "hours", limit: 1000 });
  expect(hours.rows.length).toBeGreaterThan(24 * 29);
  expect(hours.rows.length).toBeLessThanOrEqual(24 * 30);
  expect(mockCount({ tab: "days" })).toBe(30);
  expect(mockCount({ tab: "events" })).toBe(24);
  expect(mockCount({ tab: "warnings" })).toBe(40);
  const warnings = mockQuery({ tab: "warnings" });
  expect(warnings.rows.filter((r) => r[1] === null)).toHaveLength(1);
  expect(mockCount({ tab: "recordings" })).toBe(3);
  for (const tab of TABS) {
    const page = mockQuery({ tab, limit: 5 });
    expect(page.columns).toEqual(mockColumns(tab, 3));
    for (const row of page.rows) expect(row).toHaveLength(page.columns.length);
    expect(mockTotals({ tab })).toHaveLength(page.columns.length);
  }
});

test("the columns are those of the app", () => {
  const seconds = mockColumns("seconds", 3);
  expect(seconds).toHaveLength(23);
  expect(seconds[1]).toEqual({ key: "vol_mm3", title: "Counted", kind: "number", measure: "mm3", agg: "sum" });
  expect(seconds[12]).toEqual({ key: "blocked_s1", title: "Blocked S1", kind: "count", measure: "none", agg: "max" });
  expect(seconds[22]).toEqual({ key: "warn", title: "Warnings", kind: "text", measure: "none", agg: "count" });
  expect(mockColumns("hours", 3)[0]).toEqual({ key: "hour", title: "Hour", kind: "time", measure: "none", agg: "none" });
  expect(mockColumns("warnings", 3)[2].agg).toBe("max");
});

test("the same query gives the same rows, page after page", () => {
  const all = mockQuery({ tab: "seconds", offset: 1000, limit: 4 }).rows;
  expect(mockQuery({ tab: "seconds", offset: 1002, limit: 2 }).rows).toEqual([all[2], all[3]]);
  const newest = mockQuery({ tab: "seconds", sort: ["t", "desc"], limit: 1 }).rows[0];
  expect(mockQuery({ tab: "seconds", offset: 2_591_999 }).rows).toEqual([newest]);
});

test("a time range is kept to the second, and to the whole hour of an hour", () => {
  const rows = mockQuery({ tab: "seconds", sort: ["t", "desc"], limit: 1000 }).rows;
  const iso = (t: unknown) => String(t).replace(" ", "T");
  const q = { tab: "seconds" as const, from: iso(rows[20][0]), to: iso(rows[10][0]) };
  expect(mockCount(q)).toBe(10);
  expect(mockQuery(q).rows[0]).toEqual(rows[20]);
  const hour = String(mockQuery({ tab: "hours", offset: 100, limit: 1 }).rows[0][0]);
  const at = (min: string) => `${hour.substring(0, 13).replace(" ", "T")}:${min}`;
  expect(mockQuery({ tab: "hours", from: at("10:00"), to: at("20:00") }).rows.map((r) => r[0])).toEqual([hour]);
  expect(() => mockCount({ tab: "seconds", from: q.to, to: q.from })).toThrow(`to is before from: ${q.from} < ${q.to}`);
});

test("filters and sorts hold", () => {
  const page = mockQuery({
    tab: "seconds",
    sort: ["peak_mm", "desc"],
    filters: [{ column: "peak_mm", op: "min", value: 200 }, { column: "live", op: "in", value: [1] }],
  });
  const peaks = page.rows.map((r) => r[7] as number);
  expect(peaks.length).toBeGreaterThan(0);
  expect(Math.min(...peaks)).toBeGreaterThanOrEqual(200);
  expect(peaks).toEqual([...peaks].sort((a, b) => b - a));
  expect(page.rows.every((r) => r[5] === 1)).toBe(true);
  const tare = mockQuery({ tab: "events", filters: [{ column: "text", op: "contains", value: "TARE" }] });
  expect(tare.rows.length).toBeGreaterThan(0);
  expect(tare.rows.every((r) => String(r[2]).toLowerCase().includes("tare"))).toBe(true);
});

test("a column there is none of is refused", () => {
  expect(() => mockQuery({ tab: "events", sort: ["nope", "asc"] })).toThrow('no column "nope" on tab "events"');
  expect(() => mockCount({ tab: "events", filters: [{ column: "nope", op: "min", value: 1 }] })).toThrow("nope");
});

test("totals follow the columns", () => {
  const { columns, rows } = mockQuery({ tab: "hours", limit: 1000 });
  const totals = mockTotals({ tab: "hours" });
  expect(totals[0]).toBeNull();
  const vol = columns.findIndex((c) => c.key === "vol_m3");
  expect(totals[vol]).toBeCloseTo(rows.reduce((a, r) => a + (r[vol] as number), 0), 6);
  const wander = columns.findIndex((c) => c.key === "wander_mm");
  expect(totals[wander]).toBe(Math.max(...rows.map((r) => r[wander] as number)));
});
