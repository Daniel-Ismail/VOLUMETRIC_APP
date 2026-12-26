import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { AppInfo, Warning } from "../backend/types";
import { fixtureSnapshot, mockSettings } from "../panels/testing";
import { useApp } from "../state/store";
import { Sidebar } from "./Sidebar";

const WARNINGS: Warning[] = [
  { key: "wander", text: "BELT WANDER 61 mm left", tone: "bad", since_ms: 0 },
  { key: "no-speed", text: "BELT SPEED NOT SET  ·  nothing is counted", tone: "warn", since_ms: 0 },
];

/** Puts the fixture in the store with `active` in force and the recording figures given. */
function show(active: Warning[], recording = false, recording_frames = 0) {
  const snap = fixtureSnapshot();
  useApp.setState({ snapshot: { ...snap, recording, recording_frames, warnings: { ...snap.warnings, active } } });
}

beforeEach(() => {
  localStorage.clear();
  useApp.setState({ page: "live", maximised: {}, snapshot: null, settings: null, appInfo: null });
});

test("lists the six pages, marks the current one, badges the alerts", () => {
  show(WARNINGS);
  render(<Sidebar />);
  const nav = screen.getByRole("navigation", { name: "Pages" });
  const buttons = within(nav).getAllByRole("button");
  expect(buttons.map((b) => b.title)).toEqual(["Live", "Sensors", "Data", "History", "Alerts", "Settings"]);
  const current = () => buttons.filter((b) => b.getAttribute("aria-current") === "page").map((b) => b.title);
  expect(current()).toEqual(["Live"]);

  const alerts = within(nav).getByRole("button", { name: /^Alerts/ });
  expect(alerts).toHaveTextContent("2");
  act(() => show([]));
  expect(alerts).toHaveTextContent(/^Alerts$/);

  fireEvent.click(within(nav).getByRole("button", { name: "Data" }));
  expect(useApp.getState().page).toBe("data");
  expect(current()).toEqual(["Data"]);
});

test("shows the recording and data lines", async () => {
  show([]);
  render(<Sidebar />);
  expect(screen.getByText("Recording off")).toBeInTheDocument();
  // Nothing is said about the data until the app has told its size.
  expect(screen.queryByText(/^Data .* days$/)).toBeNull();

  const settings = await mockSettings({ retention_days: 31 });
  act(() => {
    show([], true, 1284);
    useApp.setState({ appInfo: { data_bytes: 2_100_000_000 } as AppInfo });
    useApp.getState().setSettings(settings);
  });
  expect(screen.getByText("Recording · 1,284 frames")).toBeInTheDocument();
  expect(screen.getByText("Data 2.1 GB · 31 days")).toBeInTheDocument();
});

test("names the sensors as the snapshot does", () => {
  const { container } = render(<Sidebar />);
  // Without a snapshot only the recording line is there.
  expect(container.querySelectorAll("p")).toHaveLength(1);
  act(() => show([]));
  const note = screen.getByTitle("3 × VL53L8CX 8×8");
  expect(note).toHaveTextContent(/^3 × VL53L8CX 8×8$/);
  expect(note.querySelector("svg")).toHaveClass("lucide-cpu");
});
