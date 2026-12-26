import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { backend } from "../backend";
import { useApp } from "../state/store";
import { PageWindow } from "./PageWindow";
import { PAGE_KEY, savePageState } from "./persist";

vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));

beforeEach(() => {
  localStorage.clear();
  useApp.setState({ snapshot: null, settings: null, toasts: [], sheet: null, dialog: null, page: "live", maximised: {} });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Waits until the start-up requests have settled. */
async function started() {
  await waitFor(() => expect(useApp.getState().snapshot).not.toBeNull());
  await waitFor(() => expect(useApp.getState().settings).not.toBeNull());
}

test.each([
  ["history", "Mining Sentry · History", "Key figures"],
  ["alerts", "Mining Sentry · Alerts", "Past warnings"],
] as const)("the window of %s has its bar and the page alone", async (page, title, card) => {
  render(<PageWindow page={page} />);
  const bar = within(screen.getByRole("heading", { level: 1, name: title }).closest("header")!);
  expect(bar.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Minimise", "Maximise", "Close"]);
  expect(within(screen.getByRole("main")).getByRole("region", { name: card })).toBeInTheDocument();
  await started();
  expect(screen.queryByRole("navigation")).toBeNull();
  const main = screen.getByRole("main");
  expect(screen.queryAllByRole("contentinfo").filter((el) => !main.contains(el))).toEqual([]);
  expect(screen.queryByText(/^frames [\d,]+ · bad \d+$/)).toBeNull();
  expect(screen.queryByText("MINING SENTRY")).toBeNull();
});

test("it shows the toasts and asks the page's questions", async () => {
  render(<PageWindow page="history" />);
  await started();
  act(() => void useApp.getState().pushToast("counters reset", "ok", 5000));
  expect(screen.getByRole("button", { name: "counters reset" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reset total" }));
  expect(screen.getByRole("alertdialog", { name: "Reset the total" })).toBeInTheDocument();
});

test("the keys of the main window do nothing in it", async () => {
  render(<PageWindow page="alerts" />);
  await started();
  const invoke = vi.spyOn(backend(), "invoke");
  fireEvent.click(screen.getByRole("button", { name: "Maximise Histograms" }));
  for (const key of ["1", "2", "3", "4", "5", "6", "Escape", " ", "e", "a", "?"]) {
    expect(fireEvent.keyDown(document, { key })).toBe(true);
  }
  expect(useApp.getState()).toMatchObject({ page: "live", sheet: null, maximised: { alerts: "spike-hist" } });
  expect(invoke.mock.calls.filter(([cmd]) => cmd === "pause")).toEqual([]);
});

test("its maximised card is its own: what the main window keeps is neither taken nor changed", async () => {
  savePageState({ page: "sensors", maximised: { history: "gauge" }, coverage: false, mesh: true });
  const kept = localStorage.getItem(PAGE_KEY);
  useApp.setState({ maximised: { history: "gauge" } });
  render(<PageWindow page="history" />);
  await started();
  expect(screen.getByRole("region", { name: "Trends" })).not.toHaveClass("hidden");
  fireEvent.click(screen.getByRole("button", { name: "Maximise Trends" }));
  expect(screen.getByRole("region", { name: "Trends" })).toHaveAttribute("data-maximised");
  expect(localStorage.getItem(PAGE_KEY)).toBe(kept);
});

test.each(["history", "alerts"] as const)("the window of %s offers no way to a page it does not have", async (page) => {
  render(<PageWindow page={page} />);
  await started();
  expect(screen.queryByRole("button", { name: "Open in a window" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Open in Data" })).toBeNull();
});

test("Escape closes the question, and only that", async () => {
  render(<PageWindow page="history" />);
  await started();
  fireEvent.click(screen.getByRole("button", { name: "Maximise Trends" }));
  fireEvent.click(screen.getByRole("button", { name: "Reset total" }));
  const cancel = screen.getByRole("button", { name: "Cancel" });
  expect(fireEvent.keyDown(cancel, { key: "Escape" })).toBe(false);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(fireEvent.keyDown(document, { key: "Escape" })).toBe(true);
  expect(useApp.getState().maximised).toEqual({ history: "trends" });
});

test("its first frame is that of a page window already", async () => {
  savePageState({ page: "sensors", maximised: { history: "gauge" }, coverage: false, mesh: true });
  window.history.replaceState(null, "", "?window=history");
  vi.resetModules();
  try {
    const { useApp: fresh } = await import("../state/store");
    expect(fresh.getState()).toMatchObject({ windowPage: "history", maximised: {} });
    window.history.replaceState(null, "", "/");
    vi.resetModules();
    const { useApp: main } = await import("../state/store");
    expect(main.getState()).toMatchObject({ windowPage: null, page: "sensors", maximised: { history: "gauge" } });
  } finally {
    window.history.replaceState(null, "", "/");
    vi.resetModules();
  }
});
