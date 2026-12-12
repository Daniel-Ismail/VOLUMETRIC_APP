import { fireEvent, getDefaultNormalizer, render, screen } from "@testing-library/react";
import { backend } from "../backend";
import type { Snapshot } from "../backend/types";
import { useApp } from "../state/store";
import { Tare, tintOf } from "./Tare";
import { fixtureSnapshot, mockSettings } from "./testing";

/** Texts as written, space for space. */
const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

/** The committed snapshot with a tare of 800 mm on every zone and no test running. */
function taredSnapshot(): Snapshot {
  const snap = fixtureSnapshot();
  const zones = snap.n * snap.res * snap.res;
  snap.arrays.tare_dist = new Float32Array(zones).fill(800);
  snap.tare = {
    ...snap.tare,
    on: true,
    exists: true,
    test: null,
    log: [],
    per_sensor: Array.from({ length: snap.n }, (_, s): [string, string] => [
      `S${s + 1}  TARE ${snap.res}×${snap.res}`,
      "avg 800 mm",
    ]),
  };
  return snap;
}

beforeEach(() => {
  useApp.setState({ snapshot: taredSnapshot(), settings: null, toasts: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("tintOf centres on the median", () => {
  const tints = tintOf([800, 800, 790, 810]);
  const expected = [0, 0, -2 / 3, 2 / 3];
  expect(tints).toHaveLength(4);
  tints.forEach((t, i) => expect(Math.abs(t - expected[i])).toBeLessThan(1e-9));
});

test("SECONDS to FRAMES converts the duration", async () => {
  useApp.getState().setSettings(await mockSettings({ tare_duration: [5, "s"] }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Tare />);

  fireEvent.click(screen.getByRole("button", { name: "SECONDS" }));

  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { tare_duration: [75, "f"] } });
  expect(await screen.findByDisplayValue("75")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "FRAMES" })).toBeInTheDocument();
});

test("START TARE calls the command and shows the reply in the log", async () => {
  useApp.getState().setSettings(await mockSettings({ tare_duration: [5, "s"] }));
  const reply = "> TARE TEST 5 s · keep the belt EMPTY";
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue(reply);
  render(<Tare />);

  fireEvent.click(screen.getByRole("button", { name: "START TARE" }));

  expect(invoke).toHaveBeenCalledWith("tare_start", { mode: "s", value: 5 });
  const log = screen.getByRole("log");
  expect(await screen.findByText(/^\d\d:\d\d:\d\d {2}> TARE TEST 5 s · keep the belt EMPTY$/, exact)).toBeInTheDocument();
  expect(log).toHaveTextContent("> TARE TEST 5 s · keep the belt EMPTY");
});

test("a clicked cell selects and a typed value edits", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "mm" }));
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue("S1 R1 C6 = 801.5 mm");
  render(<Tare />);
  expect(screen.getByText("no zone", exact)).toBeInTheDocument();

  // S1, row 0, column 5 as drawn: zone 5 of sensor 0.
  fireEvent.click(screen.getByRole("button", { name: "S1 R1 C6" }));
  expect(screen.getByText("S1  R1 C6", exact)).toBeInTheDocument();

  const box = screen.getByLabelText("zone distance");
  expect(box).toHaveValue("800");
  fireEvent.change(box, { target: { value: "801.5" } });
  fireEvent.keyDown(box, { key: "Enter" });

  expect(invoke).toHaveBeenCalledWith("tare_edit", { sensor: 0, zone: 5, mm: 801.5 });
});
