import { act, fireEvent, getDefaultNormalizer, render, screen, within } from "@testing-library/react";
import { backend } from "../backend";
import type { Settings, Snapshot } from "../backend/types";
import { fixtureSnapshot, mockSettings } from "../panels/testing";
import { useApp } from "../state/store";
import { TareAllSheet } from "./TareAllSheet";

const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };
const LOG = Array.from({ length: 8 }, (_, i) => `10:00:0${i}  line ${i}`);

/** The committed snapshot with a tare of 800, 900 and 1000 mm on the three sensors. */
function taredSnapshot(): Snapshot {
  const snap = fixtureSnapshot();
  const rr = snap.res * snap.res;
  snap.arrays.tare_dist = Float32Array.from({ length: snap.n * rr }, (_, i) => 800 + 100 * Math.floor(i / rr));
  snap.tare = {
    ...snap.tare,
    exists: true,
    log: LOG,
    per_sensor: [1, 2, 3].map((k) => [`S${k}  TARE 8×8`, `avg ${700 + 100 * k} mm`]),
  };
  return snap;
}

async function open(snap = taredSnapshot(), patch: Partial<Settings> = {}) {
  useApp.getState().setSettings(await mockSettings({ units: "mm", ...patch }));
  useApp.setState({ snapshot: snap, sheet: "tare-all", dialog: null, toasts: [] });
  render(<TareAllSheet />);
  return screen.getByRole("dialog", { name: "Tare" });
}

/** The cell "S2 R1 C6" in its sensor's grid. */
const zone = (name: string) =>
  within(screen.getByRole("region", { name: `${name.slice(0, 2)} tare` })).getByRole("button", { name });
const box = () => screen.getByLabelText("zone distance");

afterEach(() => {
  vi.restoreAllMocks();
});

test("every sensor's tare stands side by side under the viewer's titles", async () => {
  const sheet = await open();
  const grids = within(sheet).getAllByRole("region", { name: /^S\d tare$/ });
  expect(grids).toHaveLength(3);
  for (const [i, grid] of grids.entries()) {
    expect(within(grid).getAllByRole("button")).toHaveLength(64);
    expect(within(grid).getByText(`S${i + 1}  TARE 8×8`, exact)).toBeInTheDocument();
    expect(within(grid).getByText(`avg ${800 + 100 * i} mm`)).toBeInTheDocument();
    expect(within(grid).getByRole("button", { name: `S${i + 1} R1 C1` })).toHaveTextContent(String(800 + 100 * i));
  }
});

test("a picked zone opens the value box and Apply sends the distance", async () => {
  await open();
  expect(screen.queryByLabelText("zone distance")).toBeNull();
  fireEvent.click(zone("S2 R1 C6"));
  expect(screen.getByText("S2  R1 C6", exact)).toBeInTheDocument();
  expect(box()).toHaveValue("900");
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue("S2 R1 C6 = 790 mm");
  fireEvent.change(box(), { target: { value: "790" } });
  // Leaving the box is not enough: only Apply or ENTER sends.
  fireEvent.blur(box());
  expect(invoke).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith("tare_edit", { sensor: 1, zone: 5, mm: 790 });
  expect(screen.getByRole("log").textContent).toMatch(/ {2}S2 R1 C6 = 790 mm$/);
});

test("a pick, a typed value and ENTER are enough", async () => {
  await open();
  fireEvent.click(zone("S2 R1 C6"));
  const field = box() as HTMLInputElement;
  expect(field).toHaveFocus();
  expect(field.value.substring(field.selectionStart!, field.selectionEnd!)).toBe("900");
  // Another zone, and the same one again, bring the focus back.
  for (const name of ["S3 R2 C1", "S3 R2 C1"]) {
    field.blur();
    fireEvent.click(zone(name));
    expect(field).toHaveFocus();
    expect(field.value.substring(field.selectionStart!, field.selectionEnd!)).toBe("1000");
  }
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue("S3 R2 C1 = 790 mm");
  fireEvent.change(field, { target: { value: "790" } });
  await act(async () => fireEvent.keyDown(field, { key: "Enter" }));
  expect(invoke).toHaveBeenCalledWith("tare_edit", { sensor: 2, zone: 8, mm: 790 });
});

test("three grids side by side write inches in full, set closer", async () => {
  const snap = taredSnapshot();
  snap.arrays.tare_dist = new Float32Array(192).fill(796.8);
  await open(snap, { units: "in" });
  expect(zone("S3 R1 C1").textContent).toBe("31.37");
  expect(zone("S3 R1 C1").className).toContain("tracking-");
});

test("one zone is picked at a time, over all sensors; a click on its name drops it", async () => {
  await open();
  fireEvent.click(zone("S2 R1 C6"));
  fireEvent.click(zone("S3 R2 C1"));
  expect(zone("S2 R1 C6")).toHaveAttribute("aria-pressed", "false");
  expect(zone("S3 R2 C1")).toHaveAttribute("aria-pressed", "true");
  expect(box()).toHaveValue("1000");
  fireEvent.click(screen.getByText("S3  R2 C1", exact));
  expect(screen.queryByLabelText("zone distance")).toBeNull();
});

test("during a test every grid shows its running means and the bar its progress", async () => {
  const snap = taredSnapshot();
  snap.tare.test = { progress: 0.5, text: "2.5 / 5 s", running_means_in_arrays: true };
  snap.tare.per_sensor = [1, 2, 3].map((k) => [`S${k}  MEASURING`, "2.5 / 5 s"]);
  snap.arrays.tare_live = new Float32Array(192).fill(777);
  await open(snap);
  for (const k of [1, 2, 3]) expect(zone(`S${k} R1 C1`)).toHaveTextContent("777");
  expect(screen.getByText("S3  MEASURING", exact)).toBeInTheDocument();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
  expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
});

test("the sheet takes, switches, undoes and clears the tare", async () => {
  await open(undefined, { tare_duration: [5, "s"] });
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue("ok");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Take tare" })));
  expect(invoke).toHaveBeenLastCalledWith("tare_start", { mode: "s", value: 5 });
  await act(async () => fireEvent.click(screen.getByText("TARE  ON", exact)));
  expect(invoke).toHaveBeenLastCalledWith("tare_toggle", { on: false });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Undo" })));
  expect(invoke).toHaveBeenLastCalledWith("tare_undo");
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(useApp.getState().dialog?.action).toBe("Clear tare");
});

test("the last five lines of the log are shown; All lines opens the rest", async () => {
  await open();
  expect(screen.getByRole("log").textContent).toBe(LOG.slice(3).join("\n"));
  fireEvent.click(screen.getByRole("button", { name: "All lines" }));
  expect(useApp.getState().sheet).toBe("tare-log");
});
