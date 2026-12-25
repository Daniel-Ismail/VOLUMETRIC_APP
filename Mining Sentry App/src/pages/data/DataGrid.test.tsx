import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { backend } from "../../backend";
import type { DataPage as Page, DataQuery } from "../../backend/types";
import { mockSettings } from "../../panels/testing";
import { Dialog } from "../../shell/Dialog";
import { useApp } from "../../state/store";
import { DataPage } from "./DataPage";
import { giveSize } from "./testing";

beforeEach(async () => {
  localStorage.clear();
  giveSize();
  // The stored data ends when the tests start; a view leaves out the last seconds before now.
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 10_000 });
  useApp.setState({ page: "data", dataTab: "seconds", maximised: {}, dialog: null, toasts: [] });
  useApp.getState().setSettings(await mockSettings());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** The last query a page of rows was asked for with. */
function lastQuery(invoke: { mock: { calls: unknown[][] } }): DataQuery {
  const calls = invoke.mock.calls.filter(([cmd]) => cmd === "data_query");
  return (calls[calls.length - 1][1] as { q: DataQuery }).q;
}

/** The page with its first rows in. */
async function show(range?: string) {
  const invoke = vi.spyOn(backend(), "invoke");
  render(
    <>
      <DataPage />
      <Dialog />
    </>,
  );
  if (range) fireEvent.click(screen.getByRole("button", { name: range }));
  const grid = await screen.findByRole("grid");
  await waitFor(() => expect(within(grid).getAllByRole("row").length).toBeGreaterThan(2));
  return { invoke, grid };
}

test("the grid sorts and filters through the query", async () => {
  const { invoke } = await show("Last 24 h");
  const header = () => screen.getByRole("columnheader", { name: /^Peak \(mm\)/ });
  const sort = () => fireEvent.click(screen.getByRole("button", { name: "Peak (mm)" }));
  expect(lastQuery(invoke).sort).toEqual(["t", "desc"]);
  expect(header()).toHaveAttribute("aria-sort", "none");
  sort();
  await waitFor(() => expect(lastQuery(invoke).sort).toEqual(["peak_mm", "asc"]));
  expect(header()).toHaveAttribute("aria-sort", "ascending");
  sort();
  await waitFor(() => expect(lastQuery(invoke).sort).toEqual(["peak_mm", "desc"]));
  expect(header()).toHaveAttribute("aria-sort", "descending");
  sort();
  await waitFor(() => expect(lastQuery(invoke).sort).toBeUndefined());
  expect(header()).toHaveAttribute("aria-sort", "none");

  fireEvent.click(screen.getByRole("button", { name: "Filter Peak (mm)" }));
  fireEvent.change(screen.getByLabelText("Min"), { target: { value: "200" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  await waitFor(() => expect(lastQuery(invoke).filters).toEqual([{ column: "peak_mm", op: "min", value: 200 }]));
  expect(screen.queryByLabelText("Min")).toBeNull();

  // The chip in the toolbar takes the filter off again.
  fireEvent.click(screen.getByRole("button", { name: "Peak (mm) ≥ 200" }));
  await waitFor(() => expect(lastQuery(invoke).filters).toBeUndefined());
});

test("only the rows in view are drawn, and the footer counts them", async () => {
  const { grid } = await show("All");
  await waitFor(() => expect(screen.getByText("Showing 500 of 2,592,000 rows")).toBeInTheDocument());
  const rows = within(grid).getAllByRole("row");
  expect(rows.length).toBeGreaterThan(18);
  expect(rows.length).toBeLessThan(60);
  expect(grid).toHaveAttribute("aria-rowcount", "2592002");
  expect(screen.getByText("Seconds are kept 30 days; minutes, hours and days are kept.")).toBeInTheDocument();
  const totals = rows[rows.length - 1];
  expect(within(totals).getAllByRole("gridcell")[0]).toHaveTextContent("Totals");
});

test("a tab without a measured column has no totals", async () => {
  const { grid } = await show("All");
  fireEvent.click(screen.getByRole("tab", { name: "Minutes" }));
  await screen.findByRole("columnheader", { name: /^Minute/ });
  expect(screen.getByText("Totals")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Events" }));
  await screen.findByRole("columnheader", { name: /^Kind/ });
  await waitFor(() => expect(screen.getByText(/^Showing \d+ of/)).toBeInTheDocument());
  expect(screen.queryByText("Totals")).toBeNull();
  const count = Number(/of ([\d,]+) rows/.exec(screen.getByText(/^Showing/).textContent!)![1].replaceAll(",", ""));
  expect(grid.isConnected ? grid : screen.getByRole("grid")).toHaveAttribute("aria-rowcount", String(count + 1));
});

test("rows not read yet hold their place, and scrolling to the end reads the last page", async () => {
  const { invoke, grid } = await show("All");
  await waitFor(() => expect(screen.getByText(/^Showing 500 of/)).toBeInTheDocument());
  const scroller = grid.parentElement!;
  Object.defineProperty(scroller, "scrollHeight", { value: 400_000 * 34 + 76 });
  act(() => {
    scroller.scrollTop = 400_000 * 34 + 76 - 600;
    fireEvent.scroll(scroller);
  });
  expect(within(grid).getAllByText("…").length).toBeGreaterThan(0);
  await waitFor(() => expect(lastQuery(invoke).offset).toBe(2_591_500));
  await waitFor(() => expect(within(grid).queryByText("…")).toBeNull());
  const rows = within(grid).getAllByRole("row");
  expect(rows[rows.length - 2]).toHaveAttribute("aria-rowindex", "2592001");
});

test("a failed read is told in the grid's place", async () => {
  vi.spyOn(backend(), "invoke").mockRejectedValue("the database is locked");
  render(<DataPage />);
  expect(await screen.findByText("Could not read the data: the database is locked")).toBeInTheDocument();
});

test("the recordings tab replays and deletes", async () => {
  const { invoke } = await show("All");
  fireEvent.click(screen.getByRole("tab", { name: "Recordings" }));
  const buttons = await screen.findAllByRole("button", { name: "Replay" });
  expect(buttons).toHaveLength(3);
  expect(screen.queryByRole("columnheader", { name: /^Id/ })).toBeNull();
  const page = (await backend().invoke("data_query", {
    q: { tab: "recordings", sort: ["started", "desc"] },
  })) as Page;
  const [id, , , title, , path] = page.rows[0];

  const row = buttons[0].closest("tr")!;
  fireEvent.click(within(row).getByRole("button", { name: "Delete" }));
  const dialog = screen.getByRole("alertdialog", { name: "Delete the recording" });
  expect(dialog).toHaveTextContent(`${title} and its file are removed.`);
  expect(invoke).not.toHaveBeenCalledWith("recording_delete", expect.anything());
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("recording_delete", { id }));
  await waitFor(() => expect(screen.getAllByRole("button", { name: "Replay" })).toHaveLength(2));

  fireEvent.click(screen.getAllByRole("button", { name: "Open folder" })[0]);
  expect(invoke).toHaveBeenCalledWith("open_folder", { kind: "recordings" });
  fireEvent.click(screen.getAllByRole("button", { name: "Replay" })[0]);
  await waitFor(() => expect(useApp.getState().page).toBe("live"));
  expect(invoke).toHaveBeenCalledWith("source_connect", { kind: "replay", path: page.rows[1][5] });
  expect(path).not.toBe(page.rows[1][5]);
});

test("the recordings are read again once a delete is answered", async () => {
  useApp.setState({ dataTab: "recordings" });
  const { invoke } = await show("All");
  const counts = () => invoke.mock.calls.filter(([cmd]) => cmd === "data_count").length;
  fireEvent.click((await screen.findAllByRole("button", { name: "Delete" }))[0]);
  const before = counts();
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(counts()).toBe(before + 1));
  await act(() => new Promise((r) => setTimeout(r, 1700)));
  expect(counts()).toBe(before + 1);
});

test("a filter in force keeps its chip when its tab cannot be read", async () => {
  const { invoke } = await show("Last 24 h");
  fireEvent.click(screen.getByRole("button", { name: "Filter Peak (mm)" }));
  fireEvent.change(screen.getByLabelText("Min"), { target: { value: "200" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  fireEvent.click(screen.getByRole("tab", { name: "Minutes" }));
  await screen.findByRole("columnheader", { name: /^Minute/ });
  invoke.mockRejectedValue("the database is locked");
  fireEvent.click(screen.getByRole("tab", { name: "Seconds" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Peak (mm) ≥ 200" }));
  expect(screen.queryByRole("button", { name: "Peak (mm) ≥ 200" })).toBeNull();
});

test("a recording that cannot be replayed is told and the page stays", async () => {
  useApp.setState({ dataTab: "recordings" });
  const { invoke } = await show("All");
  const [replay] = await screen.findAllByRole("button", { name: "Replay" });
  invoke.mockRejectedValue("the file is gone");
  fireEvent.click(replay);
  await waitFor(() => expect(useApp.getState().toasts.map((t) => t.text)).toContain("the file is gone"));
  expect(useApp.getState().page).toBe("data");
});

test("the export takes the rows the grid shows", async () => {
  const { invoke } = await show("Last 24 h");
  const exported = () => invoke.mock.calls.filter(([cmd]) => cmd === "data_export_csv");
  const { offset: _offset, limit: _limit, ...shown } = lastQuery(invoke);
  expect(shown.to).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
  await waitFor(() => expect(exported()).toEqual([["data_export_csv", { q: shown }]]));
});

test("a range that ends before it starts has no rows and no export", async () => {
  const { invoke } = await show("Last 24 h");
  fireEvent.click(screen.getByRole("button", { name: "Custom" }));
  const [from, to] = ["From", "To"].map((name) => screen.getByLabelText(name));
  for (const [field, value] of [[from, "2026-02-02T10:00"], [to, "2026-02-01T10:00"]] as const) {
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  }
  await screen.findByText("No rows");
  const exportCsv = screen.getByRole("button", { name: "Export CSV" });
  expect(exportCsv).toBeDisabled();
  fireEvent.click(exportCsv);
  expect(invoke.mock.calls.filter(([cmd]) => cmd === "data_export_csv")).toEqual([]);
  expect(useApp.getState().toasts).toEqual([]);
});
