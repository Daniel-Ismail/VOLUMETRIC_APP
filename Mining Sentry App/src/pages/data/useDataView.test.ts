import { StrictMode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { backend } from "../../backend";
import type { DataPage, DataQuery } from "../../backend/types";
import { useApp } from "../../state/store";
import { useDataView } from "./useDataView";

type Query = Omit<DataQuery, "offset" | "limit">;

const COLUMNS: DataPage["columns"] = [{ key: "t", title: "Time", kind: "time", measure: "none", agg: "none" }];
const COUNT = 3000;

/** The page the backend answers for `q`: each row names its tab and its number. */
function page(q: DataQuery): DataPage {
  const n = Math.min(q.limit!, COUNT - q.offset!);
  return { columns: COLUMNS, rows: Array.from({ length: n }, (_, i) => [`${q.tab} ${q.offset! + i}`]) };
}

function answer(cmd: string, args?: Record<string, unknown>): unknown {
  if (cmd === "data_count") return COUNT;
  if (cmd === "data_totals") return [null];
  return page(args!.q as DataQuery);
}

function spy() {
  return vi.spyOn(backend(), "invoke").mockImplementation(async (cmd, args) => answer(cmd, args) as never);
}

/** The offsets of the pages asked for, in order. */
function offsets(invoke: ReturnType<typeof spy>): unknown[] {
  return invoke.mock.calls.filter(([cmd]) => cmd === "data_query").map(([, a]) => (a!.q as DataQuery).offset);
}

beforeEach(() => {
  useApp.setState({ toasts: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("useDataView fetches pages of 500 once", async () => {
  const invoke = spy();
  const { result } = renderHook(() => useDataView({ tab: "seconds" }));
  act(() => result.current.ensure(0, 10));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(offsets(invoke)).toEqual([0]);
  expect(invoke).toHaveBeenCalledWith("data_query", { q: { tab: "seconds", offset: 0, limit: 500 } });
  act(() => result.current.ensure(1200, 1210));
  expect(result.current.rowAt(1200)).toBeUndefined();
  await waitFor(() => expect(result.current.rowAt(1200)).toEqual(["seconds 1200"]));
  act(() => result.current.ensure(5, 6));
  expect(offsets(invoke)).toEqual([0, 1000]);
  for (const cmd of ["data_count", "data_totals"]) {
    expect(invoke.mock.calls.filter(([c]) => c === cmd)).toEqual([[cmd, { q: { tab: "seconds" } }]]);
  }
  expect(result.current.count).toBe(COUNT);
  expect(result.current.totals).toEqual([null]);
  expect(result.current.columns).toEqual(COLUMNS);
  const rows = result.current.loadedRows();
  expect(rows).toHaveLength(1000);
  expect(result.current.loaded).toBe(1000);
  expect(rows[500]).toEqual(["seconds 1000"]);
});

test("at most two fetches run at a time and the rest follow in order", async () => {
  const waiting: (() => void)[] = [];
  let running = 0;
  let most = 0;
  const invoke = vi.spyOn(backend(), "invoke").mockImplementation((cmd, args) => {
    running += 1;
    most = Math.max(most, running);
    return new Promise((resolve) => {
      waiting.push(() => {
        running -= 1;
        resolve(answer(cmd, args) as never);
      });
    });
  });
  const { result } = renderHook(() => useDataView({ tab: "seconds" }));
  act(() => result.current.ensure(0, 2400));
  while (waiting.length > 0) await act(async () => waiting.shift()!());
  expect(most).toBe(2);
  expect(offsets(invoke)).toEqual([0, 500, 1000, 1500, 2000]);
  expect(result.current.loading).toBe(false);
});

test("nothing past the last row is asked for", async () => {
  const invoke = spy();
  const { result } = renderHook(() => useDataView({ tab: "seconds" }));
  await waitFor(() => expect(result.current.count).toBe(COUNT));
  act(() => result.current.ensure(2990, 9000));
  await waitFor(() => expect(result.current.rowAt(2999)).toBeDefined());
  expect(offsets(invoke)).toEqual([0, 2500]);
});

test("an answer to the query before is ignored", async () => {
  const late: (() => void)[] = [];
  vi.spyOn(backend(), "invoke").mockImplementation((cmd, args) => {
    const q = args!.q as DataQuery;
    if (q.tab === "seconds" && cmd === "data_query") {
      return new Promise((resolve) => late.push(() => resolve(page(q) as never)));
    }
    return Promise.resolve(answer(cmd, args) as never);
  });
  const { result, rerender } = renderHook((q: Query) => useDataView(q), { initialProps: { tab: "seconds" } as Query });
  rerender({ tab: "minutes" });
  await waitFor(() => expect(result.current.rowAt(0)).toEqual(["minutes 0"]));
  await act(async () => late[0]());
  expect(result.current.rowAt(0)).toEqual(["minutes 0"]);
  expect(result.current.loadedRows()).toHaveLength(500);
});

test("an equal query is not fetched again, refresh fetches again", async () => {
  const invoke = spy();
  const { result, rerender } = renderHook((q: Query) => useDataView(q), {
    initialProps: { tab: "seconds", sort: ["t", "desc"] } as Query,
  });
  await waitFor(() => expect(result.current.loading).toBe(false));
  rerender({ tab: "seconds", sort: ["t", "desc"] });
  expect(offsets(invoke)).toEqual([0]);
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.count).toBe(COUNT));
  expect(offsets(invoke)).toEqual([0, 0]);
});

test("a failure is held and toasted once", async () => {
  vi.spyOn(backend(), "invoke").mockRejectedValue("the database is locked");
  const { result } = renderHook(() => useDataView({ tab: "seconds" }));
  await waitFor(() => expect(result.current.error).toBe("the database is locked"));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toEqual([
    ["Could not read the data: the database is locked", "bad"],
  ]);
});

test("an effect run twice reads the view once", async () => {
  const invoke = spy();
  const { result } = renderHook(() => useDataView({ tab: "seconds" }), { wrapper: StrictMode });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.rowAt(0)).toEqual(["seconds 0"]);
  expect(result.current.count).toBe(COUNT);
  expect(invoke).toHaveBeenCalledTimes(3);
});

/** The hook over 300,000 rows whose reads wait for `next`, which answers the oldest one. */
function slow() {
  const waiting: (() => void)[] = [];
  const invoke = vi.spyOn(backend(), "invoke").mockImplementation(
    (cmd, args) =>
      new Promise((resolve) => {
        const q = args!.q as DataQuery;
        const rows = Array.from({ length: q.limit ?? 0 }, (_, i) => [`row ${q.offset! + i}`]);
        const value = cmd === "data_count" ? 300_000 : cmd === "data_totals" ? [null] : { columns: COLUMNS, rows };
        waiting.push(() => resolve(value as never));
      }),
  );
  const { result } = renderHook(() => useDataView({ tab: "seconds" }));
  const pages = () => offsets(invoke).map((offset) => (offset as number) / 500);
  const show = (page: number) => act(() => result.current.ensure(page * 500, page * 500 + 20));
  const next = () => act(async () => waiting.shift()!());
  const rest = async () => {
    while (waiting.length > 0) await next();
  };
  return { result, pages, show, next, rest };
}

test("the page in view is read first and those scrolled past are not read", async () => {
  const { result, pages, show, next, rest } = slow();
  show(0);
  expect(pages()).toEqual([0]);
  for (const page of [1, 60, 250, 498]) show(page);
  show(500);
  await next();
  await next();
  expect(pages()).toEqual([0, 500]);
  await rest();
  expect(pages()).toEqual([0, 500]);
  expect(result.current.rowAt(250_000)).toEqual(["row 250000"]);
  expect(result.current.totals).toEqual([null]);
  expect(result.current.loading).toBe(false);
});

test("a page dropped is read when the view returns to it, one on its way is not read twice", async () => {
  const { result, pages, show, next, rest } = slow();
  show(100);
  show(400);
  await next();
  expect(pages()).toEqual([0, 400]);
  show(100);
  show(400);
  show(100);
  await rest();
  expect(pages()).toEqual([0, 400, 100]);
  expect(result.current.rowAt(50_000)).toEqual(["row 50000"]);
});

test("a waiting page next to the view is still read, after those in view", async () => {
  const { pages, show, rest } = slow();
  show(10);
  show(11);
  show(12);
  await rest();
  // Page 10 is two pages off by then.
  expect(pages()).toEqual([0, 12, 11]);
});
