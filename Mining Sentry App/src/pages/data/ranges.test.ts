import { RANGES, localText, rangeBounds, upToNow } from "./ranges";

const now = new Date(2026, 11, 24, 10, 20, 30);

test("rangeBounds for today and the last 24 h", () => {
  expect(rangeBounds("today", now)).toEqual({ from: "2026-12-24T00:00:00", to: "2026-12-25T00:00:00" });
  expect(rangeBounds("24h", now)).toEqual({ from: "2026-12-23T10:20:30" });
});

test("rangeBounds for the other ranges", () => {
  expect(rangeBounds("yesterday", now)).toEqual({ from: "2026-12-23T00:00:00", to: "2026-12-24T00:00:00" });
  expect(rangeBounds("7d", now)).toEqual({ from: "2026-12-17T10:20:30" });
  expect(rangeBounds("30d", now)).toEqual({ from: "2026-11-24T10:20:30" });
  expect(rangeBounds("all", now)).toEqual({});
});

test("a custom range is the one given, to the second", () => {
  expect(rangeBounds("custom", now, { from: "2026-12-01T08:00", to: "2026-12-02T09:30:15" })).toEqual({
    from: "2026-12-01T08:00:00",
    to: "2026-12-02T09:30:15",
  });
  expect(rangeBounds("custom", now, { from: "", to: "" })).toEqual({});
  expect(rangeBounds("custom", now)).toEqual({});
});

test("the ranges stand in their order", () => {
  expect(RANGES.map((r) => r.label)).toEqual([
    "Today", "Yesterday", "Last 24 h", "Last 7 days", "Last 30 days", "All", "Custom",
  ]);
  expect(localText(now)).toBe("2026-12-24T10:20:30");
});

/** 24 December 2026, 10:`minute`:`second`. */
const at = (minute: number, second: number, ms = 0) => new Date(2026, 11, 24, 10, minute, second, ms);

test("a view of seconds ends 5 s before now, on the whole second", () => {
  for (const tab of ["seconds", "events", "warnings", "recordings"] as const) {
    expect(upToNow({ tab }, at(20, 30, 900))).toEqual({ tab, to: "2026-12-24T10:20:25" });
    expect(upToNow({ tab }, at(20, 2))).toEqual({ tab, to: "2026-12-24T10:19:57" });
  }
});

test("a view of minutes ends with the last minute that is surely stored", () => {
  for (const tab of ["minutes", "hours", "days"] as const) {
    // The end is exclusive: up to 10:20 the last minute is 10:19.
    expect(upToNow({ tab }, at(20, 59, 999))).toEqual({ tab, to: "2026-12-24T10:20:00" });
    expect(upToNow({ tab }, at(20, 5))).toEqual({ tab, to: "2026-12-24T10:20:00" });
    // The row of 10:20 is written after 10:21:00.
    expect(upToNow({ tab }, at(21, 0))).toEqual({ tab, to: "2026-12-24T10:20:00" });
    expect(upToNow({ tab }, at(21, 4, 999))).toEqual({ tab, to: "2026-12-24T10:20:00" });
    expect(upToNow({ tab }, at(21, 5))).toEqual({ tab, to: "2026-12-24T10:21:00" });
  }
});

test("an end before the cap is kept, a later one is not", () => {
  const early = { tab: "seconds", from: "2026-12-24T08:00:00", to: "2026-12-24T09:00:00" } as const;
  expect(upToNow(early, at(20, 30))).toEqual(early);
  expect(upToNow({ ...early, tab: "minutes" }, at(20, 30))).toEqual({ ...early, tab: "minutes" });
  expect(upToNow({ ...early, to: "2026-12-25T00:00:00" }, at(20, 30)).to).toBe("2026-12-24T10:20:25");
});

const TABS = ["seconds", "events", "warnings", "recordings", "minutes", "hours", "days"] as const;
/** No row lies between these, and midnight is no part of a minute, an hour or a day. */
const EMPTY = { from: "2026-12-24T00:00:00", to: "2026-12-24T00:00:00" };

test("a start at or after the end is an empty view on every tab", () => {
  for (const tab of TABS) {
    // Later than what is stored.
    expect(upToNow({ tab, from: "2026-12-24T10:20:28" }, at(20, 30))).toEqual({ tab, ...EMPTY });
    // The end typed before the start, and the same time twice.
    const typed = { tab, from: "2026-12-24T09:15:00" };
    expect(upToNow({ ...typed, to: "2026-12-23T08:00:00" }, at(20, 30))).toEqual({ tab, ...EMPTY });
    expect(upToNow({ ...typed, to: typed.from }, at(20, 30))).toEqual({ tab, ...EMPTY });
    // "Today" just after midnight.
    const midnight = new Date(2026, 11, 24, 0, 0, 2);
    expect(upToNow({ tab, ...rangeBounds("today", midnight) }, midnight)).toEqual({ tab, ...EMPTY });
  }
});

test("a start within the running hour or day still shows it", () => {
  const from = "2026-12-24T10:05:00";
  for (const tab of ["minutes", "hours", "days"] as const) {
    expect(upToNow({ tab, from }, at(20, 30))).toEqual({ tab, from, to: "2026-12-24T10:20:00" });
  }
});
