import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { backend } from "../backend";
import type { Warning } from "../backend/types";
import { fixtureSnapshot } from "../panels/testing";
import { useApp } from "../state/store";
import { TitleBar } from "./TitleBar";

vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));

const warning = (key: string): Warning => ({ key, text: key, tone: "warn", since_ms: 0 });

function show(active: Warning[] = [], paused = false, site_name = "") {
  const snap = fixtureSnapshot();
  useApp.setState({ snapshot: { ...snap, paused, site_name, warnings: { ...snap.warnings, active } } });
}

beforeEach(() => {
  localStorage.clear();
  useApp.setState({ page: "live", sheet: null, toasts: [], resolvedTheme: "dark" });
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("the run pill pauses and the theme button flips the theme", async () => {
  const invoke = vi.spyOn(backend(), "invoke");
  show([], false, "Mine A");
  render(<TitleBar />);
  expect(screen.getByText("MINING SENTRY")).toBeInTheDocument();
  expect(screen.getByText("Mine A")).toBeInTheDocument();

  const run = screen.getByRole("button", { name: "Pause" });
  expect(run).toHaveTextContent("RUNNING");
  fireEvent.click(run);
  expect(invoke).toHaveBeenLastCalledWith("pause", { on: true });
  await waitFor(() => expect(run).toBeEnabled());
  act(() => show([], true));
  expect(screen.getByRole("button", { name: "Resume" })).toHaveTextContent("PAUSED");
  fireEvent.click(run);
  expect(invoke).toHaveBeenLastCalledWith("pause", { on: false });

  fireEvent.click(screen.getByRole("button", { name: "Switch to light theme" }));
  expect(invoke).toHaveBeenLastCalledWith("settings_set", { patch: { theme: "light" } });
  act(() => useApp.setState({ resolvedTheme: "light" }));
  fireEvent.click(screen.getByRole("button", { name: "Switch to dark theme" }));
  expect(invoke).toHaveBeenLastCalledWith("settings_set", { patch: { theme: "dark" } });
  await waitFor(() => expect(run).toBeEnabled());
});

test("the run pill takes no second click until the app has answered", () => {
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  show();
  render(<TitleBar />);
  const run = screen.getByRole("button", { name: "Pause" });
  fireEvent.click(run);
  fireEvent.click(run);
  expect(run).toBeDisabled();
  expect(invoke.mock.calls).toEqual([["pause", { on: true }]]);
});

test("the warnings pill opens Alerts and the link pill the connection sheet", () => {
  show();
  render(<TitleBar />);
  expect(screen.queryByRole("button", { name: /warning/ })).toBeNull();
  act(() => show([warning("a")]));
  expect(screen.getByRole("button", { name: "1 warning" })).toBeInTheDocument();
  act(() => show([warning("a"), warning("b")]));
  fireEvent.click(screen.getByRole("button", { name: "2 warnings" }));
  expect(useApp.getState().page).toBe("alerts");

  const link = fixtureSnapshot().link_pill[0].replace(/\s+/g, " ");
  fireEvent.click(screen.getByRole("button", { name: link }));
  expect(useApp.getState().sheet).toBe("connection");
});

test("the Export button stands right of the link pill and opens the export sheet", () => {
  show();
  render(<TitleBar />);
  const button = screen.getByRole("button", { name: "Export" });
  expect(button.previousElementSibling).toBe(screen.getByTitle("Connection"));
  fireEvent.click(button);
  expect(useApp.getState().sheet).toBe("export");
});

test("the recording pill counts the frames while recording, right of the run pill", () => {
  show();
  const record = (recording: boolean, recording_frames: number) =>
    act(() => useApp.setState({ snapshot: { ...fixtureSnapshot(), recording, recording_frames } }));
  render(<TitleBar />);
  record(false, 0);
  expect(screen.queryByText(/^REC/)).toBeNull();
  record(true, 1234);
  const pill = screen.getByText("REC · 1,234 frames").parentElement!;
  expect(pill).toHaveClass("text-bad");
  expect(pill.previousElementSibling).toBe(screen.getByRole("button", { name: "Pause" }));
  record(false, 0);
  expect(screen.queryByText(/^REC/)).toBeNull();
});

test("the clock shows the local date and time", () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 7, 5, 9) });
  try {
    render(<TitleBar />);
    expect(screen.getByText("2026-12-24 07:05:09")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText("2026-12-24 07:05:10")).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});
