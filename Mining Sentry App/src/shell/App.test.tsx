import { readFileSync } from "node:fs";
import { StrictMode } from "react";
import { join } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { backend } from "../backend";
import { decodeSnapshot } from "../backend/decode";
import { encodeSnapshot } from "../backend/encode";
import type { SnapshotHead, Warning } from "../backend/types";
import { useApp } from "../state/store";
import App from "./App";
import { savePageState } from "./persist";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    minimize: vi.fn(),
    toggleMaximize: vi.fn(),
    close: vi.fn(),
    onThemeChanged: vi.fn(async () => () => {}),
  }),
}));

const fixture = new Uint8Array(
  readFileSync(join(__dirname, "..", "backend", "__fixtures__", "snapshot.bin")),
);

/** The fixture with sequence number `seq` and the warnings `active`. */
function frame(seq: number, active: Warning[]): Uint8Array {
  const { arrays, ...rest } = decodeSnapshot(fixture)!;
  const list = Object.entries(arrays);
  const head: SnapshotHead = {
    ...rest,
    seq,
    warnings: { ...rest.warnings, active },
    arrays: list.map(([name, a]) => ({
      name,
      kind: a instanceof Float32Array ? 1 : 2,
      count: a.length,
    })),
  };
  return encodeSnapshot(head, list);
}

beforeEach(() => {
  localStorage.clear();
  useApp.setState({ snapshot: null, toasts: [], sheet: null, dialog: null });
});

afterEach(async () => {
  window.history.replaceState({}, "", "/");
  vi.restoreAllMocks();
  await backend().invoke("pause", { on: false });
});

test("shows the product name and the pills", async () => {
  render(<App />);
  expect(screen.getByText("MINING SENTRY")).toBeInTheDocument();
  expect(await screen.findByRole("button", { name: "Pause" })).toHaveTextContent("RUNNING");
});

test("Space pauses through the backend", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Pause" });
  fireEvent.keyDown(document, { key: " " });
  expect(await screen.findByText("PAUSED", undefined, { timeout: 300 })).toBeInTheDocument();
  expect(useApp.getState().snapshot?.paused).toBe(true);
});

test("? opens the shortcuts sheet and Escape closes it", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Pause" });
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.keyDown(document, { key: "?", shiftKey: true });
  const sheet = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
  expect(sheet).toHaveTextContent("Pause / resume");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a new warning raises a toast", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Pause" });
  const wander: Warning = { key: "wander", text: "BELT WANDER 62 mm right", tone: "bad", since_ms: 0 };
  vi.spyOn(backend(), "snapshot").mockResolvedValue(frame(1_000_000, [wander]));
  // The toast (a button that dismisses it); the status line shows the same text.
  expect(await screen.findByRole("button", { name: "BELT WANDER 62 mm right" })).toBeInTheDocument();
  expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toContainEqual([
    "BELT WANDER 62 mm right",
    "bad",
  ]);
});

test("digits switch pages, ? opens the shortcuts, Escape restores a maximised card", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Pause" });
  const nav = screen.getByRole("navigation", { name: "Pages" });
  const press = (key: string) => fireEvent.keyDown(document, { key });

  press("2");
  expect(useApp.getState().page).toBe("sensors");
  expect(within(nav).getByRole("button", { name: "Sensors" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("region", { name: "Serial console" })).toBeInTheDocument();
  press("m");
  expect(screen.getByRole("region", { name: "Spike monitor" })).toBeInTheDocument();
  press("d");
  expect(screen.getByRole("region", { name: "Belt tracking" })).toBeInTheDocument();
  press("1");
  expect(useApp.getState().page).toBe("live");

  fireEvent.click(screen.getByRole("button", { name: "Maximise From above" }));
  const top = screen.getByRole("region", { name: "From above" });
  expect(top).toHaveAttribute("data-maximised");
  expect(screen.getByRole("region", { name: "Belt in 3D", hidden: true })).toHaveClass("hidden");
  press("?");
  const sheet = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
  expect(sheet).toHaveTextContent("Close a sheet or restore a card");
  act(() => useApp.getState().confirm({ title: "Sure", text: "", action: "Go", tone: "accent", onConfirm() {} }));

  // One thing goes at each press, the one on top first: the dialog, the sheet, then the
  // maximised card. It makes no difference where the focus is.
  fireEvent.keyDown(sheet, { key: "Escape" });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  press("Escape");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(top).toHaveAttribute("data-maximised");
  press("Escape");
  expect(top).not.toHaveAttribute("data-maximised");
  expect(fireEvent.keyDown(document, { key: "Escape" })).toBe(true);

  press("e");
  expect(await screen.findByRole("dialog", { name: "Export" })).toBeInTheDocument();
});

test("behind a sheet the keys of the pages rest", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Pause" });
  fireEvent.keyDown(document, { key: "?" });
  for (const key of ["2", "6", "m", "d"]) fireEvent.keyDown(document, { key });
  expect(useApp.getState()).toMatchObject({ page: "live", sheet: "shortcuts" });
  fireEvent.keyDown(document, { key: "Escape" });
  expect(useApp.getState().sheet).toBeNull();
  fireEvent.keyDown(document, { key: "2" });
  expect(useApp.getState().page).toBe("sensors");
  fireEvent.keyDown(document, { key: "1" });
});

test("while a dialog is open every key but Escape rests, wherever the focus is", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Pause" });
  const invoke = vi.spyOn(backend(), "invoke");
  const views = useApp.getState().resetViewRequested;
  act(() => useApp.getState().confirm({ title: "Sure", text: "", action: "Go", tone: "bad", onConfirm() {} }));
  const paused = () => invoke.mock.calls.filter(([cmd]) => cmd === "pause").length;

  for (const target of [document, screen.getByRole("button", { name: "Cancel" })]) {
    // Not taken from the page either: Space still presses the button that has the focus.
    for (const key of ["e", " ", "?", "2", "m", "d", "r"]) expect(fireEvent.keyDown(target, { key })).toBe(true);
  }
  expect(useApp.getState()).toMatchObject({ sheet: null, page: "live", resetViewRequested: views });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(paused()).toBe(0);

  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  fireEvent.keyDown(document, { key: " " });
  expect(paused()).toBe(1);
});

test("renders the page shell with the status bar", async () => {
  localStorage.setItem("layout.v1", "{}");
  render(<App />);
  expect(screen.getByRole("navigation", { name: "Pages" })).toBeInTheDocument();
  expect(await screen.findByText(/^frames [\d,]+ · bad \d+$/)).toBeInTheDocument();
  expect(document.querySelector("[class*='dv-']")).toBeNull();
  expect(localStorage.getItem("layout.v1")).toBeNull();
});

test("the page kept is shown at start, and a card the page does not have hides nothing", async () => {
  savePageState({ page: "sensors", maximised: { sensors: "gone" }, coverage: false, mesh: true });
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  await screen.findByRole("button", { name: "Pause" });
  expect(screen.getByRole("region", { name: "Serial console" })).not.toHaveClass("hidden");
  expect(useApp.getState()).toMatchObject({ maximised: {}, coverage: false, mesh: true });
});

test("the connection sheet takes the focus and gives it back to the link pill", async () => {
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  await screen.findByRole("button", { name: "Pause" });
  const link = screen.getByTitle("Connection");
  link.focus();
  fireEvent.click(link);
  const sheet = screen.getByRole("dialog", { name: "Connection" });
  expect(sheet).toContainElement(document.activeElement as HTMLElement);
  await waitFor(() => expect(within(sheet).getByRole("button", { name: "Scan" })).toBeEnabled());
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(link);
});

test("the raw values, the tare and its log open over the Live page", async () => {
  useApp.setState({ page: "live", maximised: {} });
  render(<App />);
  await screen.findByRole("button", { name: "Pause" });
  const card = screen.getByRole("region", { name: "Sensors" });
  fireEvent.click(within(card).getByRole("button", { name: "Raw values" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Raw values" })).getByRole("button", { name: "Close" }));
  fireEvent.click(within(card).getByRole("button", { name: "Tare" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Tare" })).getByRole("button", { name: "All lines" }));
  expect(screen.getByRole("dialog", { name: "Tare log" })).toBeInTheDocument();
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
});

test("A opens the adjust sheet, and its way to the spike monitor closes it", async () => {
  useApp.setState({ page: "live", maximised: {} });
  render(<App />);
  await screen.findByRole("button", { name: "Pause" });
  fireEvent.keyDown(document, { key: "a" });
  const sheet = screen.getByRole("dialog", { name: "Adjust" });
  fireEvent.click(await within(sheet).findByRole("button", { name: "SPIKE MONITOR" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(useApp.getState().page).toBe("alerts");
});

test("the Export button of the title bar opens the export sheet", async () => {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  const sheet = screen.getByRole("dialog", { name: "Export" });
  expect(within(sheet).getByRole("button", { name: "Export CSV" })).toBeInTheDocument();
  expect(await within(sheet).findByText("C:\\MiningSentry\\exports")).toBeInTheDocument();
  fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the app's facts are read again every 60 s", async () => {
  const every = vi.spyOn(globalThis, "setInterval");
  const invoke = vi.spyOn(backend(), "invoke");
  render(<App />);
  await screen.findByRole("button", { name: "Pause" });
  const asked = () => invoke.mock.calls.filter(([cmd]) => cmd === "app_info").length;
  expect(asked()).toBe(1);
  const timers = every.mock.calls.filter(([, ms]) => ms === 60_000);
  expect(timers).toHaveLength(1);
  await act(async () => (timers[0][0] as () => void)());
  expect(asked()).toBe(2);
});

/** Starts the window with `app_info` answering `store_ok`; the other commands go through. */
function renderWithStore(storeOk: boolean) {
  useApp.setState({ appInfo: null });
  const b = backend();
  const invoke = b.invoke.bind(b);
  vi.spyOn(b, "invoke").mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    const answer = await invoke(cmd, args);
    return (cmd === "app_info" ? { ...(answer as object), store_ok: storeOk } : answer) as never;
  });
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

const STORE_TOAST = "database could not be opened · nothing is stored";

test("a database that could not be opened is told once", async () => {
  renderWithStore(false);
  await screen.findByRole("button", { name: "Pause" });
  await waitFor(() => expect(useApp.getState().appInfo?.store_ok).toBe(false));
  await new Promise((r) => setTimeout(r, 50));
  const toasts = useApp.getState().toasts.filter((t) => t.text === STORE_TOAST);
  expect(toasts.map((t) => t.tone)).toEqual(["bad"]);
  // The error duration (6 s), longer than an ordinary toast's 5 s.
  expect(toasts[0].until - Date.now()).toBeGreaterThan(5000);
});

test("an open database raises no toast", async () => {
  renderWithStore(true);
  await screen.findByRole("button", { name: "Pause" });
  await waitFor(() => expect(useApp.getState().appInfo?.store_ok).toBe(true));
  await new Promise((r) => setTimeout(r, 50));
  expect(useApp.getState().toasts.filter((t) => t.text === STORE_TOAST)).toEqual([]);
});

test("an address that names a page shows that page alone", async () => {
  window.history.replaceState({}, "", "/?window=alerts");
  render(<App />);
  expect(screen.getByText("Mining Sentry · Alerts")).toBeInTheDocument();
  expect(await screen.findByRole("region", { name: "Warnings now" })).toBeInTheDocument();
  await waitFor(() => expect(useApp.getState().snapshot).not.toBeNull());
  expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();
  expect(screen.queryByText("MINING SENTRY")).toBeNull();
});

test("an address that names a page without a window shows the main window", async () => {
  window.history.replaceState({}, "", "/?window=settings");
  render(<App />);
  expect(screen.getByRole("navigation", { name: "Pages" })).toBeInTheDocument();
  await screen.findByRole("button", { name: "Pause" });
});

test("Escape restores a maximised filter card after its slider was used", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Pause" });
  act(() => useApp.setState({ page: "sensors", maximised: {}, sheet: null, dialog: null }));
  const card = screen.getByRole("region", { name: "Outlier filter" });
  fireEvent.click(within(card).getByRole("button", { name: "Maximise Outlier filter" }));
  expect(card).toHaveAttribute("data-maximised");
  const slider = within(card).getAllByRole("slider")[0];
  slider.focus();
  fireEvent.keyDown(slider, { key: "Escape" });
  expect(card).not.toHaveAttribute("data-maximised");
});
