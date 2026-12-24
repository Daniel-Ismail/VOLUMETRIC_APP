import { act, fireEvent, getDefaultNormalizer, render, screen } from "@testing-library/react";
import { backend } from "../../backend";
import { decodeSnapshot } from "../../backend/decode";
import { mockBackend } from "../../backend/mock";
import type { Settings } from "../../backend/types";
import { useApp } from "../../state/store";
import { FilterCard } from "./FilterCard";
import { fixtureSnapshot, mockSettings } from "../../panels/testing";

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
  render(<FilterCard />);

  expect(snap.filter.max_h_mm).toBe(680);
  expect(screen.getByText("MAX HEIGHT  68.0 cm", exact)).toBeInTheDocument();
  expect(screen.getByText("SPIKE  > 12.0 cm", exact)).toBeInTheDocument();
});

test("the fill square rejects 9 and flashes", async () => {
  useApp.getState().setSettings(await mockSettings({ fill_around: 2 }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<FilterCard />);

  const box = screen.getByLabelText("fill square") as HTMLInputElement;
  fireEvent.change(box, { target: { value: "9" } });
  fireEvent.keyDown(box, { key: "Enter" });

  expect(box.value).toBe("2");
  expect(invoke).not.toHaveBeenCalled();
  const toasts = useApp.getState().toasts;
  expect(toasts.map((t) => [t.text, t.tone])).toEqual([[FILL_FLASH, "warn"]]);
});

test("FILTER OFF keeps the labels readable and greys the sliders", async () => {
  useApp.getState().setSettings(await mockSettings());
  const snap = fixtureSnapshot();
  snap.filter = { ...snap.filter, on: false };
  useApp.setState({ snapshot: snap });
  render(<FilterCard />);

  expect(screen.getByText("FILTER  OFF", exact)).toHaveAttribute("aria-pressed", "false");
  // They carry the limits in force.
  const { max_h, spike, confirm, fill } = snap.filter.labels;
  for (const label of [max_h, spike, confirm, fill]) {
    const text = screen.getByText(label, exact);
    expect(text).toHaveClass("text-muted");
    expect(text).not.toHaveClass("text-muted/60");
  }
  for (const slider of screen.getAllByRole("slider")) expect(slider).toHaveClass("accent-muted");
  expect(screen.getByLabelText("fill square").closest("label")).not.toHaveClass("opacity-50");
});

test("a slider label follows the drag and the filter changes only on release", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "mm" }));
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue(null);
  render(<FilterCard />);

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
  render(<FilterCard />);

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
  render(<FilterCard />);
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
  render(<FilterCard />);
  fireEvent.click(screen.getByRole("button", { name: "SPIKE MONITOR" }));
  expect(useApp.getState().page).toBe("alerts");
});

test("the filter card keeps the viewer's commands", async () => {
  useApp.getState().setSettings(await mockSettings({ fill_mode: "hold" }));
  const b = backend();
  const invoke = vi.spyOn(b, "invoke");
  render(<FilterCard />);
  await act(async () => fireEvent.click(screen.getByText("FILTER  ON", exact)));
  expect(invoke).toHaveBeenCalledWith("filter_set", { on: false });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "HOLD" })));
  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { fill_mode: "avg" } });
  expect(screen.getByRole("button", { name: "AVG" })).toBeInTheDocument();
});

test("the blocked zones' warning stands on the card while in force", async () => {
  useApp.getState().setSettings(await mockSettings());
  render(<FilterCard />);
  expect(screen.queryByRole("status")).toBeNull();
  const snap = fixtureSnapshot();
  snap.warnings.blocked = "S3 WINDOW DIRTY  ·  20 zones blocked 12 s";
  act(() => useApp.setState({ snapshot: snap }));
  expect(screen.getByRole("status").textContent).toBe(snap.warnings.blocked);
});
