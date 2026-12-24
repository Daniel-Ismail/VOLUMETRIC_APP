import { readFileSync } from "node:fs";
import { StrictMode } from "react";
import { join } from "node:path";
import { fireEvent, getDefaultNormalizer, render, screen, waitFor } from "@testing-library/react";
import { backend } from "../backend";
import { decodeSnapshot } from "../backend/decode";
import { encodeSnapshot } from "../backend/encode";
import type { SnapshotHead, Warning } from "../backend/types";
import { useApp } from "../state/store";
import App from "./App";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    minimize: vi.fn(),
    toggleMaximize: vi.fn(),
    close: vi.fn(),
    onThemeChanged: vi.fn(async () => () => {}),
  }),
}));

/** Texts as published: the pills carry two spaces after the dot. */
const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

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
  useApp.setState({ snapshot: null, toasts: [] });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await backend().invoke("pause", { on: false });
});

test("shows the product name and the pills", async () => {
  render(<App />);
  expect(screen.getByText("MINING SENTRY")).toBeInTheDocument();
  expect(await screen.findByText("●  LIVE", exact)).toBeInTheDocument();
});

test("Space pauses through the backend", async () => {
  render(<App />);
  await screen.findByText("●  LIVE", exact);
  fireEvent.keyDown(document, { key: " " });
  expect(await screen.findByText("○  PAUSED", exact, { timeout: 300 })).toBeInTheDocument();
  expect(useApp.getState().snapshot?.paused).toBe(true);
});

test("? opens the shortcuts sheet and Escape closes it", async () => {
  render(<App />);
  await screen.findByText("●  LIVE", exact);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.keyDown(document, { key: "?", shiftKey: true });
  const sheet = screen.getByRole("dialog", { name: "KEYBOARD SHORTCUTS" });
  expect(sheet).toHaveTextContent("Pause / resume");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a new warning raises a toast", async () => {
  render(<App />);
  await screen.findByText("●  LIVE", exact);
  const wander: Warning = { key: "wander", text: "BELT WANDER 62 mm right", tone: "bad", since_ms: 0 };
  vi.spyOn(backend(), "snapshot").mockResolvedValue(frame(1_000_000, [wander]));
  // The toast (a button that dismisses it); the status line shows the same text.
  expect(await screen.findByRole("button", { name: "BELT WANDER 62 mm right" })).toBeInTheDocument();
  expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toContainEqual([
    "BELT WANDER 62 mm right",
    "bad",
  ]);
});

test("the default layout holds the viewer's panels and D opens the dashboard", async () => {
  localStorage.clear();
  render(<App />);
  await screen.findByText("●  LIVE", exact);
  expect([...useApp.getState().openPanels].sort()).toEqual(
    ["belt", "kpis", "profile", "raw", "tare", "topview", "view3d"],
  );
  expect(screen.getAllByText("3D VIEW").length).toBeGreaterThan(0);
  fireEvent.keyDown(document, { key: "d" });
  expect(useApp.getState().openPanels).toContain("dashboard");
  expect(screen.getAllByText("BELT DASHBOARD").length).toBeGreaterThan(0);
  await waitFor(() => expect(localStorage.getItem("layout.v1") ?? "").toContain("dashboard"));
});

test("under strict mode D still opens the dashboard and closes it again", async () => {
  localStorage.clear();
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  await screen.findByText("●  LIVE", exact);
  fireEvent.keyDown(document, { key: "d" });
  expect(useApp.getState().openPanels).toContain("dashboard");
  expect(screen.getAllByText("BELT DASHBOARD").length).toBeGreaterThan(0);
  fireEvent.keyDown(document, { key: "d" });
  expect(useApp.getState().openPanels).not.toContain("dashboard");
  expect(screen.queryAllByText("BELT DASHBOARD")).toHaveLength(0);
});

test("the shortcuts sheet takes the focus and gives it back", async () => {
  render(<App />);
  await screen.findByText("●  LIVE", exact);
  const opener = screen.getByRole("button", { name: "Keyboard shortcuts" });
  opener.focus();
  fireEvent.click(opener);
  const sheet = screen.getByRole("dialog", { name: "KEYBOARD SHORTCUTS" });
  expect(sheet).toContainElement(document.activeElement as HTMLElement);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(opener);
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
  await screen.findByText("●  LIVE", exact);
  await waitFor(() => expect(useApp.getState().appInfo?.store_ok).toBe(false));
  await new Promise((r) => setTimeout(r, 50));
  const toasts = useApp.getState().toasts.filter((t) => t.text === STORE_TOAST);
  expect(toasts.map((t) => t.tone)).toEqual(["bad"]);
  // The error duration (6 s), longer than an ordinary toast's 5 s.
  expect(toasts[0].until - Date.now()).toBeGreaterThan(5000);
});

test("an open database raises no toast", async () => {
  renderWithStore(true);
  await screen.findByText("●  LIVE", exact);
  await waitFor(() => expect(useApp.getState().appInfo?.store_ok).toBe(true));
  await new Promise((r) => setTimeout(r, 50));
  expect(useApp.getState().toasts.filter((t) => t.text === STORE_TOAST)).toEqual([]);
});
