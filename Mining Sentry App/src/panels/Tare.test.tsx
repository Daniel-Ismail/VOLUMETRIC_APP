import { fireEvent, getDefaultNormalizer, render, screen, waitFor } from "@testing-library/react";
import { backend } from "../backend";
import type { Snapshot } from "../backend/types";
import { useApp } from "../state/store";
import { Tare, terminalLines, tintOf } from "./Tare";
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
  await waitFor(() =>
    expect(log.textContent).toMatch(/^\d\d:\d\d:\d\d {2}> TARE TEST 5 s · keep the belt EMPTY$/m),
  );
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

/** Picks S1 R1 C6 (zone 5 of sensor 0) and types `text` into the zone box with Enter. */
function editZone(text: string) {
  fireEvent.click(screen.getByRole("button", { name: "S1 R1 C6" }));
  const box = screen.getByLabelText("zone distance");
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  return box as HTMLInputElement;
}

test("an emptied zone box sets the zone back to the belt height", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "mm" }));
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue("S1 R1 C6 = not set (belt height)");
  render(<Tare />);

  editZone("");

  expect(invoke).toHaveBeenCalledWith("tare_edit", { sensor: 0, zone: 5, mm: null });
});

test("a zone typed in cm is sent in mm", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "cm" }));
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue("S1 R1 C6 = 80.5 cm");
  render(<Tare />);

  editZone("80.5");

  expect(invoke).toHaveBeenCalledWith("tare_edit", { sensor: 0, zone: 5, mm: 805 });
});

test("a zone text that is not a number is refused in the terminal", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "mm" }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<Tare />);

  const box = editZone("abc");

  expect(invoke).not.toHaveBeenCalled();
  expect(box.value).toBe("800");
  expect(screen.getByRole("log").textContent).toMatch(/ {2}! 'abc' is not a distance \(10\.\.10000 mm\)$/m);
  expect(useApp.getState().toasts).toEqual([]);
});

test("the zone box sends nothing more while an edit is on its way", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "mm" }));
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  render(<Tare />);

  const box = editZone("801.5");
  fireEvent.blur(box);
  fireEvent.keyDown(box, { key: "Enter" });

  expect(invoke).toHaveBeenCalledTimes(1);
});

test("SECONDS / FRAMES takes no second click until the settings are back", async () => {
  useApp.getState().setSettings(await mockSettings({ tare_duration: [5, "s"] }));
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  render(<Tare />);

  const button = screen.getByRole("button", { name: "SECONDS" });
  fireEvent.click(button);
  fireEvent.click(button);

  expect(invoke).toHaveBeenCalledTimes(1);
  expect(button).toBeDisabled();
});

describe("terminalLines", () => {
  const HELP = [
    "Belt EMPTY -> set the time -> START TARE.",
    "Every zone's distance is averaged and saved;",
    "height = tare - distance from then on.",
  ];
  function withLog(log: string[]) {
    const snap = taredSnapshot();
    snap.tare = { ...snap.tare, log, test: null };
    return snap;
  }
  const pending = (after: string | undefined) => ({ line: "10:00:01  nothing to undo", text: "nothing to undo", after });

  test("a reply takes the place of the help", () => {
    expect(terminalLines(withLog(HELP), pending(HELP[2]))).toEqual(["10:00:01  nothing to undo"]);
  });

  test("a reply the log already ends with is not shown twice", () => {
    const log = ["10:00:00  tare ON", "10:00:01  nothing to undo"];
    expect(terminalLines(withLog(log), pending("10:00:00  tare ON"))).toEqual(log);
  });

  test("a reply goes once the log has moved on", () => {
    const log = ["10:00:00  tare ON", "10:00:02  tare OFF · every zone uses the belt height"];
    expect(terminalLines(withLog(log), pending("10:00:00  tare ON"))).toEqual(log);
  });

  test("ten lines are kept, then the progress bar", () => {
    const log = Array.from({ length: 10 }, (_, i) => `10:00:0${i}  line ${i}`);
    const snap = withLog([...log, "[############............] 2.5 / 5 s"]);
    snap.tare.test = { progress: 0.5, text: "2.5 / 5 s", running_means_in_arrays: false };
    const lines = terminalLines(snap, pending(log[9]));
    expect(lines).toHaveLength(11);
    expect(lines[0]).toBe(log[1]);
    expect(lines[9]).toBe("10:00:01  nothing to undo");
    expect(lines[10]).toBe("[############............] 2.5 / 5 s");
  });
});
