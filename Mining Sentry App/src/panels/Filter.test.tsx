import { act, fireEvent, getDefaultNormalizer, render, screen } from "@testing-library/react";
import { backend } from "../backend";
import { decodeSnapshot } from "../backend/decode";
import { mockBackend } from "../backend/mock";
import type { Settings } from "../backend/types";
import { useApp } from "../state/store";
import { Filter } from "./Filter";
import { fixtureSnapshot, mockSettings } from "./testing";

const FILL_FLASH = "fill square: 1 .. 7 zones each side";

/** Texts as written, space for space. */
const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

beforeEach(() => {
  useApp.setState({ snapshot: fixtureSnapshot(), settings: null, toasts: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("slider labels use the display unit", async () => {
  // The labels are published with the snapshot: take them from a snapshot made in cm.
  const mock = mockBackend();
  const { settings } = await mock.invoke<{ settings: Settings }>("settings_set", { patch: { units: "cm" } });
  await new Promise((resolve) => setTimeout(resolve, 100));
  const snap = decodeSnapshot((await mock.snapshot(0))!)!;
  mock.dispose();
  useApp.setState({ snapshot: snap });
  useApp.getState().setSettings(settings);
  render(<Filter />);

  expect(snap.filter.max_h_mm).toBe(680);
  expect(screen.getByText("MAX HEIGHT  68.0 cm", exact)).toBeInTheDocument();
  expect(screen.getByText("SPIKE  > 12.0 cm", exact)).toBeInTheDocument();
});

test("the fill square rejects 9 and flashes", async () => {
  useApp.getState().setSettings(await mockSettings({ fill_around: 2 }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Filter />);

  const box = screen.getByLabelText("fill square") as HTMLInputElement;
  fireEvent.change(box, { target: { value: "9" } });
  fireEvent.keyDown(box, { key: "Enter" });

  expect(box.value).toBe("2");
  expect(invoke).not.toHaveBeenCalled();
  const toasts = useApp.getState().toasts;
  expect(toasts.map((t) => [t.text, t.tone])).toEqual([[FILL_FLASH, "warn"]]);
});

test("FILTER OFF greys the labels", async () => {
  useApp.getState().setSettings(await mockSettings());
  const snap = fixtureSnapshot();
  snap.filter = { ...snap.filter, on: false };
  useApp.setState({ snapshot: snap });
  render(<Filter />);

  expect(screen.getByText("FILTER  OFF", exact)).toHaveAttribute("aria-pressed", "false");
  for (const label of [snap.filter.labels.max_h, snap.filter.labels.spike, snap.filter.labels.confirm]) {
    expect(screen.getByText(label, exact)).toHaveClass("text-muted/60");
  }
});

test("a slider label follows the drag and the filter changes only on release", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "mm" }));
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue(null);
  render(<Filter />);

  const label = screen.getByText(fixtureSnapshot().filter.labels.max_h, exact);
  const slider = label.closest("label")!.querySelector("input")!;
  fireEvent.input(slider, { target: { value: "600" } });

  expect(screen.getByText("MAX HEIGHT  600 mm", exact)).toBeInTheDocument();
  expect(invoke).not.toHaveBeenCalled();

  fireEvent.change(slider, { target: { value: "600" } });
  expect(invoke).toHaveBeenCalledWith("filter_set", { maxHMm: 600 });
});

test("FILL takes no second click until the settings are back", async () => {
  useApp.getState().setSettings(await mockSettings({ fill_mode: "hold" }));
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  render(<Filter />);

  const button = screen.getByRole("button", { name: "HOLD" });
  fireEvent.click(button);
  fireEvent.click(button);

  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { fill_mode: "avg" } });
});

test("RESET COUNTERS says so", async () => {
  let release = () => {};
  const invoke = vi
    .spyOn(backend(), "invoke")
    .mockImplementation(() => new Promise<never>((resolve) => (release = () => resolve(null as never))));
  render(<Filter />);
  const button = screen.getByRole("button", { name: "RESET COUNTERS" });

  fireEvent.click(button);

  expect(invoke).toHaveBeenCalledWith("spike_reset");
  expect(useApp.getState().toasts).toEqual([]);
  await act(async () => release());
  expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toEqual([["counters reset", "ok"]]);
});

test("SPIKE MONITOR shows the Alerts page", async () => {
  useApp.getState().setSettings(await mockSettings());
  useApp.setState({ page: "sensors" });
  render(<Filter />);
  fireEvent.click(screen.getByRole("button", { name: "SPIKE MONITOR" }));
  expect(useApp.getState().page).toBe("alerts");
});
