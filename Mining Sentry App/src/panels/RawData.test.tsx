import { fireEvent, getDefaultNormalizer, render, screen, within } from "@testing-library/react";
import { backend } from "../backend";
import type { Snapshot } from "../backend/types";
import { useApp } from "../state/store";
import { matrixLines, RawData } from "./RawData";
import { fixtureSnapshot, mockSettings } from "./testing";

const SAMPLES_FLASH = "samples: a whole number 1 .. 1000";

/** Texts as written: the headers and the VIEW button carry two spaces. */
const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

/** The matrix card under the header `title`, matched space for space. */
function card(title: string): HTMLElement {
  return screen.getByText(title, exact).closest("section")!;
}

/** The committed snapshot with every sensor sending. */
function sendingSnapshot(): Snapshot {
  const snap = fixtureSnapshot();
  snap.sensors = snap.sensors.map((s) => ({ ...s, age_s: 0.05 }));
  return snap;
}

beforeEach(() => {
  useApp.setState({ snapshot: sendingSnapshot(), settings: null, toasts: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("matrixLines lays out a 4×4 raw matrix", () => {
  const values = Float32Array.from([800, 0, 12, 1234, 5, -3, 77, 9, 100, 200, 300, 400, 1, 2, 3, 4]);

  const lines = matrixLines(values, 4, "mm", "raw");

  expect(lines).toEqual([
    " 800    0   12 1234",
    "   5    0   77    9",
    " 100  200  300  400",
    "   1    2    3    4",
  ]);
});

test("AVG shows the dash and the footer", async () => {
  useApp.getState().setSettings(await mockSettings({ raw_view: "avg", avg_samples: 20 }));
  const snap = sendingSnapshot();
  const rr = snap.res * snap.res;
  const avg = new Float32Array(snap.n * rr).fill(812);
  avg[0] = Number.NaN;
  snap.arrays.avg = avg;
  snap.avg_used = snap.sensors.map(() => 7);
  useApp.setState({ snapshot: snap });

  render(<RawData />);

  const s1 = card("S1  AVG");
  expect(within(s1).getByText(/—/)).toBeInTheDocument();
  expect(within(s1).getByText("average of 7/20 frames")).toBeInTheDocument();
  expect(s1.textContent).not.toContain("NaN");
});

test("a sensor that has sent nothing shows no data", async () => {
  useApp.getState().setSettings(await mockSettings({ raw_view: "raw" }));
  const snap = sendingSnapshot();
  snap.sensors[1] = { ...snap.sensors[1], age_s: null };
  useApp.setState({ snapshot: snap });

  render(<RawData />);

  expect(within(card("S2  RAW")).getByText("no data")).toBeInTheDocument();
  expect(within(card("S1  RAW")).queryByText("no data")).toBeNull();
});

test("a bad SAMPLES value flashes and restores", async () => {
  useApp.getState().setSettings(await mockSettings({ raw_view: "avg", avg_samples: 20 }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<RawData />);

  const box = screen.getByLabelText(/^SAMPLES/) as HTMLInputElement;
  for (const text of ["abc", "0", "1001", ""]) {
    fireEvent.change(box, { target: { value: text } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("20");
  }

  const flashes = useApp.getState().toasts.filter((t) => t.text === SAMPLES_FLASH);
  expect(flashes).toHaveLength(4);
  expect(flashes.every((t) => t.tone === "warn")).toBe(true);
  expect(invoke).not.toHaveBeenCalled();
});

test("SAMPLES and VIEW are sent as settings", async () => {
  useApp.getState().setSettings(await mockSettings({ raw_view: "raw", avg_samples: 20 }));
  const invoke = vi.spyOn(backend(), "invoke");
  render(<RawData />);

  const box = screen.getByLabelText(/^SAMPLES/);
  fireEvent.change(box, { target: { value: "50" } });
  fireEvent.keyDown(box, { key: "Enter" });
  fireEvent.click(screen.getByText("VIEW:  RAW", exact));

  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { avg_samples: 50 } });
  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { raw_view: "avg" } });
  expect(useApp.getState().toasts).toEqual([]);
});

test("the console and the matrices keep the room their lines need at the smallest size", () => {
  render(<RawData />);
  const grid = screen.getByRole("region", { name: "serial console" }).parentElement!;
  // Console: 50 columns at 7 px (210) plus padding and border; a matrix: 31 columns (131) the
  // same; rows: the band, 8 lines at 7 px (73), padding and border. A narrower or lower panel
  // scrolls instead of cutting them.
  expect(grid.style.gridTemplateColumns).toBe("minmax(228px, 1.2fr) repeat(3, minmax(149px, 1fr))");
  expect(grid.style.gridTemplateRows).toBe("minmax(115px, 1fr)");
});
