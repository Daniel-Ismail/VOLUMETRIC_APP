import { act, fireEvent, getDefaultNormalizer, render, screen, within } from "@testing-library/react";
import { backend } from "../../backend";
import type { Settings, Snapshot } from "../../backend/types";
import { fixtureSnapshot, mockSettings } from "../../panels/testing";
import { useApp } from "../../state/store";
import { SensorsPage } from "./SensorsPage";
import { TareLogSheet, TareSheet } from "./TareSheet";

const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

/** The committed snapshot with a tare of 800 mm on every zone and no test running. */
function taredSnapshot(): Snapshot {
  const snap = fixtureSnapshot();
  snap.arrays.tare_dist = new Float32Array(snap.n * snap.res * snap.res).fill(800);
  snap.tare = { ...snap.tare, exists: true, log: [], per_sensor: [1, 2, 3].map((k) => [`S${k}  TARE 8×8`, "avg 800 mm"]) };
  return snap;
}

beforeEach(() => {
  localStorage.clear();
  useApp.setState({ snapshot: taredSnapshot(), page: "sensors", maximised: {}, sheet: null, dialog: null, toasts: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Opens the sheet of sensor 1 with `patch` in the settings. */
async function open(patch: Partial<Settings> = {}) {
  useApp.getState().setSettings(await mockSettings(patch));
  useApp.setState({ sheet: "tare-1" });
  render(<TareSheet k={0} />);
}

/** Picks S1 R1 C6: zone 5 of sensor 0. */
function pickZone() {
  fireEvent.click(screen.getByRole("button", { name: "S1 R1 C6" }));
}

/** Types `text` into the zone box with Enter. */
function editZone(text: string) {
  const box = screen.getByLabelText("zone distance") as HTMLInputElement;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  return box;
}

test("the tare sheet opens for one sensor", async () => {
  useApp.getState().setSettings(await mockSettings());
  render(<SensorsPage />);
  const card = screen.getByRole("region", { name: "Sensor 2" });
  fireEvent.click(within(card).getByRole("button", { name: "Edit tare" }));
  const sheet = screen.getByRole("dialog", { name: "Tare · Sensor 2" });
  expect(within(sheet).getAllByRole("button", { name: /^S2 R\d C\d$/ })).toHaveLength(64);
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
});

test("a clicked cell selects and a typed value edits", async () => {
  await open({ units: "mm" });
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue("S1 R1 C6 = 801.5 mm");
  expect(screen.getByText("no zone")).toBeInTheDocument();
  pickZone();
  expect(screen.getByText("S1  R1 C6", exact)).toBeInTheDocument();
  expect(screen.getByLabelText("zone distance")).toHaveValue("800");
  editZone("801.5");
  await act(async () => {});
  expect(invoke).toHaveBeenCalledWith("tare_edit", { sensor: 0, zone: 5, mm: 801.5 });
  expect(screen.getByRole("log").textContent).toMatch(/ {2}S1 R1 C6 = 801\.5 mm$/);
});

test("an emptied zone box sets the zone back to the belt height", async () => {
  await open();
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue("S1 R1 C6 = not set (belt height)");
  pickZone();
  editZone("");
  await act(async () => {});
  expect(invoke).toHaveBeenCalledWith("tare_edit", { sensor: 0, zone: 5, mm: null });
});

test("a zone typed in cm is sent in mm", async () => {
  await open({ units: "cm" });
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue("S1 R1 C6 = 80.5 cm");
  pickZone();
  editZone("80.5");
  await act(async () => {});
  expect(invoke).toHaveBeenCalledWith("tare_edit", { sensor: 0, zone: 5, mm: 805 });
});

test("a zone text that is not a number is refused in the terminal", async () => {
  await open();
  const invoke = vi.spyOn(backend(), "invoke");
  pickZone();
  const box = editZone("abc");
  expect(invoke).not.toHaveBeenCalled();
  expect(box.value).toBe("800");
  expect(screen.getByRole("log").textContent).toMatch(/ {2}! 'abc' is not a distance \(10\.\.10000 mm\)$/m);
  expect(useApp.getState().toasts).toEqual([]);
});

test("the zone box sends nothing more while an edit is on its way", async () => {
  await open();
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  pickZone();
  const box = editZone("801.5");
  fireEvent.blur(box);
  fireEvent.keyDown(box, { key: "Enter" });
  expect(invoke).toHaveBeenCalledTimes(1);
});

test("Undo goes to the engine, Clear asks first, a failure is toasted", async () => {
  await open();
  const invoke = vi.spyOn(backend(), "invoke").mockRejectedValue("the engine is gone");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Undo" })));
  expect(invoke).toHaveBeenCalledWith("tare_undo");
  expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toEqual([["the engine is gone", "bad"]]);
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(useApp.getState().dialog?.action).toBe("Clear tare");
});

test("during a test the sheet shows the running means, or that it waits for them", async () => {
  await open();
  const running = (means: boolean) => {
    const snap = taredSnapshot();
    snap.tare.test = { progress: 0.5, text: "2.5 / 5 s", running_means_in_arrays: means };
    snap.tare.log = ["[############............] 2.5 / 5 s"];
    snap.arrays.tare_live = new Float32Array(192).fill(777);
    act(() => useApp.setState({ snapshot: snap }));
  };
  running(true);
  expect(screen.getByRole("button", { name: "S1 R1 C6" })).toHaveTextContent("777");
  running(false);
  expect(screen.getByRole("button", { name: "S1 R1 C6" })).toHaveTextContent("");
  expect(screen.getByText("waiting for 8×8 frames…")).toBeInTheDocument();
});

test("the log sheet lists every line", () => {
  const snap = taredSnapshot();
  snap.tare.log = Array.from({ length: 9 }, (_, i) => `10:00:0${i}  line ${i}`);
  useApp.setState({ snapshot: snap, sheet: "tare-log" });
  render(<TareLogSheet />);
  const sheet = screen.getByRole("dialog", { name: "Tare log" });
  expect(within(sheet).getByRole("log").textContent).toBe(snap.tare.log.join("\n"));
});
