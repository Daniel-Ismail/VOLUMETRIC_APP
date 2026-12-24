import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { backend } from "../../backend";
import type { DataPage } from "../../backend/types";
import { fixtureSnapshot } from "../../panels/testing";
import { useApp } from "../../state/store";
import { WarningLog } from "./WarningLog";

const COLUMNS: DataPage["columns"] = [
  { key: "began", title: "Began", kind: "time", measure: "none", agg: "none" },
  { key: "ended", title: "Ended", kind: "time", measure: "none", agg: "none" },
  { key: "duration_s", title: "Duration", kind: "number", measure: "s", agg: "max" },
  { key: "key", title: "Key", kind: "text", measure: "none", agg: "none" },
  { key: "text", title: "Text", kind: "text", measure: "none", agg: "none" },
];

beforeEach(() => {
  localStorage.clear();
  useApp.setState({ snapshot: null, toasts: [], maximised: {}, page: "alerts", dataTab: "seconds" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Answers the log's reads with `rows`, of `count` in all. */
function serve(rows: DataPage["rows"], count = rows.length) {
  return vi.spyOn(backend(), "invoke").mockImplementation(async (cmd) => {
    if (cmd === "data_query") return { columns: COLUMNS, rows } as never;
    return (cmd === "data_count" ? count : COLUMNS.map(() => null)) as never;
  });
}

/** The texts of the log's rows, without the header. */
const rows = () =>
  screen.getAllByRole("row").filter((_, i) => i > 0).map((r) => within(r).getAllByRole("cell").map((c) => c.textContent));

test("the warning log reads the warnings tab", async () => {
  const many = Array.from({ length: 500 }, (_, i): DataPage["rows"][number] => [
    "2026-12-24 09:00:00", "2026-12-24 09:03:05", 185, "wander", `BELT WANDER ${i}`,
  ]);
  const invoke = serve(many, 1240);
  render(<WarningLog />);

  expect(await screen.findByText("Showing 200 of 1,240")).toBeInTheDocument();
  expect(invoke.mock.calls.filter(([cmd]) => cmd === "data_query")).toEqual([
    ["data_query", { q: { tab: "warnings", sort: ["began", "desc"], offset: 0, limit: 500 } }],
  ]);
  expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Began", "Ended", "Duration", "Warning"]);
  expect(rows()).toHaveLength(200);
  expect(rows()[0]).toEqual(["2026-12-24 09:00:00", "2026-12-24 09:03:05", "3 min 05 s", "BELT WANDER 0"]);
  expect(rows()[199][3]).toBe("BELT WANDER 199");
});

test("a warning still in force ends now and its duration runs on", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], now: new Date(2026, 11, 24, 9, 0, 12) });
  serve([
    ["2026-12-24 09:00:00", null, 3, "no-speed", "BELT SPEED NOT SET  ·  nothing is counted"],
    ["2026-12-24 08:00:00", "2026-12-24 09:02:10", 3730, "dirty:3", "WINDOW DIRTY S3"],
  ]);
  render(<WarningLog />);
  await screen.findByText("now");
  expect(rows().map((r) => r[2])).toEqual(["12 s", "1 h 02 min"]);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(rows().map((r) => r[2])).toEqual(["14 s", "1 h 02 min"]);
});

test("a log without warnings says so, one that cannot be read tells why", async () => {
  serve([]);
  const { unmount } = render(<WarningLog />);
  expect(await screen.findByText("No past warnings")).toBeInTheDocument();
  unmount();
  vi.spyOn(backend(), "invoke").mockRejectedValue("the database is locked");
  render(<WarningLog />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not read the data: the database is locked");
});

test("a log read before keeps its rows when it cannot be read again, and says why", async () => {
  const { pass } = await opened();
  vi.spyOn(backend(), "invoke").mockRejectedValue("the database is locked");
  await pass(6_100);
  expect(rows()[0][3]).toBe("BELT WANDER");
  expect(screen.getByRole("status")).toHaveTextContent("Showing 1 of 1");
  expect(screen.getByRole("alert")).toHaveTextContent("Could not read the data: the database is locked");
  // The next reading that is answered takes the message away.
  serve(ENDED);
  inForce("differs");
  await pass(6_100);
  expect(rows()[0][1]).toBe("2026-12-24 09:00:20");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("totals that cannot be read leave the log as it is", async () => {
  vi.spyOn(backend(), "invoke").mockImplementation(async (cmd) => {
    if (cmd === "data_totals") throw "the totals took too long";
    return (cmd === "data_query" ? { columns: COLUMNS, rows: ENDED } : 1) as never;
  });
  render(<WarningLog />);
  expect(await screen.findByText("Showing 1 of 1")).toBeInTheDocument();
  expect(rows()[0][3]).toBe("BELT WANDER");
});

test("Open in Data shows the Warnings tab of the Data page", async () => {
  serve([]);
  render(<WarningLog />);
  fireEvent.click(screen.getByRole("button", { name: "Open in Data" }));
  expect(useApp.getState()).toMatchObject({ page: "data", dataTab: "warnings" });
  await waitFor(() => expect(screen.getByText("No past warnings")).toBeInTheDocument());
});

/** A snapshot arrives with the warnings `keys` in force. */
function inForce(...keys: string[]) {
  const snap = fixtureSnapshot();
  const active = keys.map((key) => ({ key, text: key, tone: "bad" as const, since_ms: 0 }));
  act(() => useApp.setState({ snapshot: { ...snap, warnings: { ...snap.warnings, active } } }));
}

const OPEN: DataPage["rows"] = [["2026-12-24 09:00:00", null, 3, "wander", "BELT WANDER"]];
const ENDED: DataPage["rows"] = [["2026-12-24 09:00:00", "2026-12-24 09:00:20", 20, "wander", "BELT WANDER"]];

/** The log just opened with two warnings in force, and how often each part of it has been read. */
async function opened() {
  vi.useFakeTimers();
  const invoke = serve(OPEN);
  inForce("wander", "differs");
  const view = render(<WarningLog />);
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  await pass(0);
  const reads = () => ["data_query", "data_count"].map((cmd) => invoke.mock.calls.filter(([c]) => c === cmd).length);
  expect(reads()).toEqual([1, 1]);
  return { ...view, reads, pass };
}

/** The log once the reading that follows its opening is done: two readings so far. */
async function watched() {
  const log = await opened();
  await log.pass(6_100);
  expect(log.reads()).toEqual([2, 2]);
  return log;
}

test("the log is read again once, 6 s after it is opened", async () => {
  const { reads, pass } = await opened();
  await pass(5_900);
  expect(reads()).toEqual([1, 1]);
  await pass(200);
  expect(reads()).toEqual([2, 2]);
  await pass(20_000);
  expect(reads()).toEqual([2, 2]);
});

test("a change 3 s after the opening moves that reading to 9 s", async () => {
  const { reads, pass } = await opened();
  await pass(3_000);
  inForce("wander");
  await pass(5_900);
  expect(reads()).toEqual([1, 1]);
  await pass(200);
  expect(reads()).toEqual([2, 2]);
  await pass(20_000);
  expect(reads()).toEqual([2, 2]);
});

test("the log is read again 6 s after the warnings in force change", async () => {
  const { reads, pass } = await watched();
  // The same warnings in another order are no change.
  inForce("differs", "wander");
  await pass(10_000);
  expect(reads()).toEqual([2, 2]);

  inForce("differs");
  serve(ENDED);
  await pass(5_900);
  expect(reads()).toEqual([2, 2]);
  expect(rows()[0][1]).toBe("now");
  await pass(200);
  expect(rows()[0].filter((_, i) => i < 3)).toEqual(["2026-12-24 09:00:00", "2026-12-24 09:00:20", "20 s"]);
});

test("a change leads to one reading, as do two that are 1 s apart", async () => {
  const { reads, pass } = await watched();
  inForce("wander", "differs", "no-speed");
  await pass(20_000);
  expect(reads()).toEqual([3, 3]);

  // A warning that comes and goes leaves the keys as they were, and a new row.
  inForce("wander", "differs", "no-speed", "wobble");
  await pass(1_000);
  inForce("wander", "differs", "no-speed");
  await pass(5_900);
  expect(reads()).toEqual([3, 3]);
  await pass(200);
  expect(reads()).toEqual([4, 4]);
  await pass(20_000);
  expect(reads()).toEqual([4, 4]);
});

test("the rows stay in view while the log is read again", async () => {
  const { reads, pass } = await watched();
  vi.spyOn(backend(), "invoke").mockReturnValue(new Promise<never>(() => {}));
  inForce("differs");
  await pass(7_000);
  expect(reads()).toEqual([3, 3]);
  expect(rows()[0][3]).toBe("BELT WANDER");
  expect(screen.getByText("Showing 1 of 1")).toBeInTheDocument();
});

test.each([
  ["just opened", opened, 1],
  ["with a change waiting", watched, 2],
] as const)("a log that is closed is not read again: %s", async (_, start, before) => {
  const { reads, pass, unmount } = await start();
  if (start === watched) inForce("differs");
  await pass(3_000);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  await pass(10_000);
  expect(reads()).toEqual([before, before]);
});
