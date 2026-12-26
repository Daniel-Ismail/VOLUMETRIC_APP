import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { backend } from "../backend";
import type { Settings, Snapshot } from "../backend/types";
import { fixtureSnapshot, mockSettings } from "../panels/testing";
import { useApp } from "../state/store";
import { mapSize, RawValuesSheet } from "./RawValuesSheet";

/** The committed snapshot in cm: sensor k reads 100·k + 0.4 mm in RAW and 5 mm more in AVG. */
function rawSnapshot(): Snapshot {
  const snap = fixtureSnapshot();
  const rr = snap.res * snap.res;
  const distances = (more: number) =>
    Float32Array.from({ length: snap.n * rr }, (_, i) => 100 * (Math.floor(i / rr) + 1) + 0.4 + more);
  snap.unit = "cm";
  snap.arrays.raw = distances(0);
  snap.arrays.avg = distances(5);
  return snap;
}

async function open(patch: Partial<Settings> = {}, snap = rawSnapshot()) {
  useApp.getState().setSettings(await mockSettings(patch));
  useApp.setState({ snapshot: snap, sheet: "raw", dialog: null, toasts: [] });
  render(<RawValuesSheet />);
  return screen.getByRole("dialog", { name: "Raw values" });
}

const firstZones = () => screen.getAllByTestId("zone-0-0").map((z) => z.textContent);

afterEach(() => {
  vi.restoreAllMocks();
});

test("every sensor's distances stand side by side in the display unit", async () => {
  const sheet = await open();
  expect(within(sheet).getAllByRole("img", { name: /^S\d distances$/ })).toHaveLength(3);
  expect(within(sheet).getAllByRole("figure").map((f) => f.getAttribute("aria-label"))).toEqual(["S1", "S2", "S3"]);
  expect(firstZones()).toEqual(["10.0", "20.0", "30.0"]);
  expect(within(sheet).getAllByText("distance, cm")).toHaveLength(3);
});

test("RAW / AVG writes the setting and the maps follow it", async () => {
  await open();
  const invoke = vi.spyOn(backend(), "invoke");
  expect(screen.getByRole("button", { name: "RAW" })).toHaveAttribute("aria-pressed", "true");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "AVG" })));
  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { raw_view: "avg" } });
  expect(screen.getByRole("button", { name: "AVG" })).toHaveAttribute("aria-pressed", "true");
  expect(firstZones()).toEqual(["10.5", "20.5", "30.5"]);
});

test("the samples field writes the number of averaged frames", async () => {
  await open();
  const invoke = vi.spyOn(backend(), "invoke");
  const box = screen.getByLabelText("Samples");
  fireEvent.change(box, { target: { value: "30" } });
  await act(async () => fireEvent.blur(box));
  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { avg_samples: 30 } });
});

test("a sensor without data says so in its place", async () => {
  const snap = rawSnapshot();
  snap.sensors[1] = { ...snap.sensors[1], age_s: null };
  await open({}, snap);
  expect(within(screen.getByRole("figure", { name: "S2" })).getByText("no data")).toBeInTheDocument();
  expect(screen.getAllByRole("img", { name: /distances$/ })).toHaveLength(2);
});

test("before the first snapshot the sheet waits", async () => {
  useApp.setState({ snapshot: null, sheet: "raw" });
  render(<RawValuesSheet />);
  expect(screen.getByRole("dialog", { name: "Raw values" })).toBeInTheDocument();
  expect(screen.queryByRole("figure")).toBeNull();
});

test("up to four maps stand on one row of the sheet", () => {
  // 720 px less the sheet's edge and padding.
  for (const n of [2, 3, 4]) expect(n * mapSize(n) + (n - 1) * 8).toBeLessThanOrEqual(686);
  expect(mapSize(4)).toBeGreaterThanOrEqual(160);
});
