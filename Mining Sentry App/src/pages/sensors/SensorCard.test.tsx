import { act, fireEvent, getDefaultNormalizer, render, screen, within } from "@testing-library/react";
import { backend } from "../../backend";
import { decodeSnapshot } from "../../backend/decode";
import { mockBackend } from "../../backend/mock";
import type { Snapshot } from "../../backend/types";
import { fixtureSnapshot, mockSettings } from "../../panels/testing";
import { useApp } from "../../state/store";
import { SensorCard } from "./SensorCard";

const SAMPLES_FLASH = "samples: a whole number 1 .. 1000";
/** Texts as written: the VIEW button carries two spaces. */
const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

/** Shows the committed snapshot after `change`. */
function show(change: (snap: Snapshot) => void = () => {}) {
  const snap = fixtureSnapshot();
  change(snap);
  act(() => useApp.setState({ snapshot: snap }));
}

const figure = (caption: string) => screen.getByRole("group", { name: caption }).lastChild!.textContent;

beforeEach(async () => {
  localStorage.clear();
  useApp.setState({ page: "sensors", maximised: {}, sheet: null, toasts: [] });
  useApp.getState().setSettings(await mockSettings());
  show();
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("a sensor card shows its figures and position", () => {
  render(<SensorCard k={0} />);
  const card = screen.getByRole("region", { name: "Sensor 1" });
  expect(within(card).getByText("left · x −300 mm")).toBeInTheDocument();
  expect(within(card).getByText("OK")).toBeInTheDocument();
  expect(within(card).getByLabelText("S1 zones")).toBeInTheDocument();
  expect(figure("Rate")).toBe("15.0 Hz");
  expect(figure("Peak")).toBe("359 mm");
  expect(figure("Volume")).toBe("26.80 L");
  expect(figure("Weight in fusion")).toBe("38 %");
  expect(figure("Blocked zones")).toBe("none");
  expect(figure("Tare")).toBe("none");
});

test("blocked zones, the tare and the sensor's own warning are on the card", () => {
  const text = "S1 3 zones blocked 12 s  ·  clean the window";
  show((snap) => {
    snap.sensors[0] = { ...snap.sensors[0], blocked: 3, blocked_s: 12.4 };
    snap.warnings.active = [{ key: "blocked:1", text, tone: "bad", since_ms: 0 }];
    snap.tare = { ...snap.tare, exists: true, per_sensor: [["S1  TARE 8×8", "avg 802 mm"]] };
  });
  render(<SensorCard k={0} />);
  expect(screen.getByText("Blocked")).toBeInTheDocument();
  expect(screen.getByRole("status").textContent).toBe(text);
  expect(figure("Blocked zones")).toBe("3 · 12 s");
  expect(figure("Tare")).toBe("avg 802 mm");
});

test("a sensor that has sent nothing shows no data", () => {
  show((snap) => {
    snap.sensors[1] = { ...snap.sensors[1], age_s: null, rate_hz: 0 };
  });
  render(<SensorCard k={1} />);
  expect(screen.getByText("No data")).toBeInTheDocument();
  expect(figure("Rate")).toBe("no data");
  expect(screen.queryByLabelText("S2 zones")).toBeNull();
});

test("set aside sends the command and shows the chip", async () => {
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue("S1 set aside");
  render(<SensorCard k={0} />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Set aside" })));
  expect(invoke).toHaveBeenCalledWith("sensor_set_aside", { sensor: 0, on: true });
  expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toEqual([["S1 set aside", "ok"]]);

  show((snap) => {
    snap.aside = [true, false, false];
    snap.sensors[0] = { ...snap.sensors[0], aside: true, share_pct: 0 };
  });
  expect(screen.getByText("Set aside")).toBeInTheDocument();
  expect(figure("Weight in fusion")).toBe("—");
  invoke.mockRejectedValue("S1: no such sensor");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Use" })));
  expect(invoke).toHaveBeenLastCalledWith("sensor_set_aside", { sensor: 0, on: false });
  expect(useApp.getState().toasts.at(-1)).toMatchObject({ text: "S1: no such sensor", tone: "bad" });
});

test("Raw values shows the distances with VIEW and SAMPLES", async () => {
  const invoke = vi.spyOn(backend(), "invoke");
  render(<SensorCard k={0} />);
  expect(screen.queryByLabelText("SAMPLES")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Raw values" }));
  expect(screen.getByRole("button", { name: "Raw values" })).toHaveAttribute("aria-pressed", "true");
  // The cells are in the display unit.
  expect(screen.getByText("distances in mm")).toBeInTheDocument();
  const map = screen.getByLabelText("S1 distances");
  vi.spyOn(map, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 160 } as DOMRect);
  fireEvent.mouseMove(map, { clientX: 5, clientY: 5 });
  expect(map.title).toContain("1,1: 759 mm");

  await act(async () => fireEvent.click(screen.getByText("VIEW:  RAW", exact)));
  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { raw_view: "avg" } });
  expect(screen.getByText("VIEW:  AVG", exact)).toBeInTheDocument();
  expect(screen.getByText("average of 20/20 frames")).toBeInTheDocument();
  expect(map.title).toContain("1,1: 766 mm");

  const box = screen.getByLabelText("SAMPLES");
  fireEvent.change(box, { target: { value: "50" } });
  await act(async () => fireEvent.keyDown(box, { key: "Enter" }));
  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { avg_samples: 50 } });
});

test("a bad SAMPLES value flashes and restores", async () => {
  const invoke = vi.spyOn(backend(), "invoke");
  render(<SensorCard k={0} />);
  fireEvent.click(screen.getByRole("button", { name: "Raw values" }));
  const box = screen.getByLabelText("SAMPLES") as HTMLInputElement;
  for (const text of ["abc", "0", "1001", ""]) {
    fireEvent.change(box, { target: { value: text } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("20");
  }
  expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toEqual(Array(4).fill([SAMPLES_FLASH, "warn"]));
  expect(invoke).not.toHaveBeenCalled();
});

test("Raw values writes the mock's distance in each cell; the heights stay colour only", async () => {
  const mock = mockBackend();
  const snap = decodeSnapshot((await mock.snapshot(0))!)!;
  mock.dispose();
  act(() => useApp.setState({ snapshot: snap }));
  render(<SensorCard k={0} />);
  expect(screen.queryByTestId("zone-0-0")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Raw values" }));
  expect(screen.getByTestId("zone-0-0").textContent).toBe(String(Math.round(snap.arrays.raw[0])));
  expect(screen.getByTestId("zone-7-7").textContent).toBe(String(Math.round(snap.arrays.raw[63])));
});

test("a map with decimals in its cells is larger, so that they can be read", async () => {
  useApp.getState().setSettings(await mockSettings());
  const snap = fixtureSnapshot();
  snap.unit = "in";
  useApp.setState({ snapshot: snap });
  render(<SensorCard k={0} />);
  expect(screen.getByLabelText("S1 zones")).toHaveStyle({ width: "160px" });
  fireEvent.click(screen.getByRole("button", { name: "Raw values" }));
  expect(screen.getByLabelText("S1 distances")).toHaveStyle({ width: "216px" });
  expect(screen.getByText("distances in in")).toBeInTheDocument();
});
