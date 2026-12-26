import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { backend } from "../../backend";
import type { Snapshot } from "../../backend/types";
import { fixtureSnapshot, mockSettings } from "../../panels/testing";
import { contrastRatio } from "../../lib/contrast";
import { TOKENS } from "../../lib/theme";
import { Dialog } from "../../shell/Dialog";
import { useApp } from "../../state/store";
import { FigureStrip } from "./FigureStrip";
import { peakColour } from "./peakColour";

beforeEach(async () => {
  useApp.setState({ snapshot: null, settings: null, toasts: [], dialog: null });
  useApp.getState().setSettings(await mockSettings());
});

afterEach(() => {
  vi.restoreAllMocks();
});

const figure = (name: string | RegExp) => within(screen.getByRole("group", { name }));

/** The strip over the fixture, changed by `change`. */
function show(change: (snap: Snapshot) => void = () => {}) {
  const snap = fixtureSnapshot();
  change(snap);
  useApp.setState({ snapshot: snap });
  render(<FigureStrip />);
  return snap;
}

test("the five figures show the fixture's texts", () => {
  const snap = show((s) => {
    s.speed = { ...s.speed, mode: "manual", used_mms: 260, direction: "▲ FORWARD" };
    s.kpis.texts = { ...s.kpis.texts, flow: "1,974" };
    s.unit = "mm";
    s.tbase = "h";
    s.totals = { ...s.totals, live_s: 3 * 3600 + 41 * 60, since_wall_ms: s.wall_ms };
  });
  const t = snap.kpis.texts;
  expect(screen.getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual([
    "Volume on the belt", "Flow", "Belt speed", "Height", expect.stringMatching(/^Total since \d\d:\d\d$/),
  ]);

  const volume = figure("Volume on the belt");
  expect(volume.getByText(t.volume)).toBeInTheDocument();
  expect(volume.getByText("L")).toBeInTheDocument();

  const flow = figure("Flow");
  expect(flow.getByText("1,974")).toBeInTheDocument();
  expect(flow.getByText("L/h")).toBeInTheDocument();
  expect(flow.getByText("last 3 s")).toBeInTheDocument();
  expect(flow.queryByRole("status")).toBeNull();

  // 260 mm/s, the speed in force, per hour.
  const speed = figure("Belt speed");
  expect(speed.getByText("936,000")).toBeInTheDocument();
  expect(speed.getByText("mm/h")).toBeInTheDocument();
  expect(speed.getByText("typed")).toBeInTheDocument();
  expect(speed.getByText(/FORWARD/)).toHaveTextContent("▲ FORWARD");

  const total = figure(/^Total since \d\d:\d\d$/);
  expect(total.getByText(snap.belt.total.value)).toBeInTheDocument();
  expect(total.getByText("3 h 41 min")).toBeInTheDocument();
  expect(total.queryByText(/Peak|Mean|Occupied/)).toBeNull();
  expect(total.getByRole("button", { name: "Reset" })).toBeInTheDocument();
});

test("the belt speed has the digits of the box behind the gear", async () => {
  useApp.getState().setSettings(await mockSettings({ units: "m", time_base: "min", speed_mode: "manual", speed: 1234.5678 }));
  show((s) => {
    s.unit = "m";
    s.tbase = "min";
    s.speed = { ...s.speed, mode: "manual", used_mms: 1234.5678 };
  });
  const speed = figure("Belt speed");
  expect(speed.getByText("74.074")).toBeInTheDocument();
  fireEvent.click(speed.getByRole("button", { name: "Speed settings" }));
  expect(screen.getByLabelText(/^BELT SPEED/)).toHaveValue("74.074");
});

test("without a snapshot the figures are dashes", () => {
  render(<FigureStrip />);
  expect(screen.getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual([
    "Volume on the belt", "Flow", "Belt speed", "Height", "Total",
  ]);
  expect(screen.getAllByText("—")).toHaveLength(5);
});

test("no belt speed puts the warning on the flow card", () => {
  const text = "BELT SPEED NOT SET  ·  nothing is counted";
  show((s) => {
    s.speed = { ...s.speed, mode: "manual", used_mms: 0, no_speed_text: "set the belt speed" };
    s.kpis.texts = { ...s.kpis.texts, flow: "—" };
    s.warnings = { ...s.warnings, active: [{ key: "no-speed", text, tone: "warn", since_ms: 0 }] };
  });
  const flow = figure("Flow");
  expect(flow.getByRole("status")).toHaveTextContent("BELT SPEED NOT SET");
  expect(flow.getByRole("status")).toHaveTextContent("nothing is counted");
  expect(flow.getByText("set the belt speed")).toBeInTheDocument();
  expect(flow.queryByText("last 3 s")).toBeNull();
  expect(figure("Belt speed").getByText("—")).toBeInTheDocument();
  expect(figure("Belt speed").queryByRole("status")).toBeNull();
});

test.each([
  ["board", "from the board"],
  ["sensors", "from the sensors"],
] as const)("a speed of %s says where it comes from, and a measured one that differs warns", (mode, text) => {
  show((s) => {
    s.speed = { ...s.speed, mode, used_mms: 100 };
    s.belt = { ...s.belt, differs: true, spd_text: "936,000" };
  });
  const speed = figure("Belt speed");
  expect(speed.getByText(text)).toBeInTheDocument();
  expect(speed.getByRole("status")).toHaveTextContent("measured 936,000 · DIFFERS");
  expect(speed.getByRole("status")).toHaveClass("text-bad");
});

test("with a density the total carries its mass", () => {
  show((s) => {
    s.unit = "m";
    s.density_kgm3 = 1600;
    s.totals = { ...s.totals, total_mm3: 12.625e9 };
    s.belt = { ...s.belt, total: { ...s.belt.total, value: "12.63", unit: "m³" } };
  });
  const total = figure(/^Total since/);
  expect(total.getByText("m³")).toBeInTheDocument();
  expect(total.getByText(/^20\.2 t · /)).toBeInTheDocument();
});

test("the flow carries its mass with a density, and only then", () => {
  // 0.05 m³/s of 1600 kg/m³ is 80 kg/s.
  const flowing = (density: number | null, used = 260) => (s: Snapshot) => {
    s.unit = "m";
    s.tbase = "h";
    s.density_kgm3 = density;
    s.speed = { ...s.speed, used_mms: used };
    s.kpis.flow_mm3s = 0.05e9;
  };
  show(flowing(1600));
  expect(figure("Flow").getByText("288 t/h")).toBeInTheDocument();

  const change = (density: number | null, used?: number) =>
    act(() => {
      const snap = fixtureSnapshot();
      flowing(density, used)(snap);
      useApp.setState({ snapshot: snap });
    });
  for (const none of [0, null]) {
    change(none);
    expect(figure("Flow").queryByText(/t\/h/)).toBeNull();
  }
  // Without a belt speed there is no flow, so no mass flow either.
  change(1600, 0);
  expect(figure("Flow").queryByText(/t\/h/)).toBeNull();
});

describe("the line under the belt speed", () => {
  /** Shows the strip with the speed and belt heads changed, in mm/h; gives back the line. */
  function line(speed: Partial<Snapshot["speed"]>, belt: Partial<Snapshot["belt"]> = {}) {
    show((s) => {
      s.unit = "mm";
      s.tbase = "h";
      s.speed = { ...s.speed, direction: "▲ FORWARD", meas_mms: 250, live: null, ...speed };
      s.belt = { ...s.belt, differs: false, spd_text: "900,000", var_text: "", ...belt };
    });
    return screen.getByRole("group", { name: "Belt speed" }).querySelector("p:not([role])")?.textContent;
  }

  test("from the sensors: the measured speed with its spread", () => {
    expect(line({ mode: "sensors", live: [250, 5] }, { var_text: "±18,000" })).toBe("▲ FORWARD · measured 900,000 ±18,000");
  });

  test("from the board: the board's speed with its spread, not the measured one", () => {
    expect(line({ mode: "board", live: [260, 5] }, { var_text: "±18,000" })).toBe("▲ FORWARD · board 936,000 ±18,000");
  });

  test("a board that says the belt stands is 0, a silent one is left out", () => {
    expect(line({ mode: "board", live: [0, 0] })).toBe("▲ FORWARD · board 0");
    cleanup();
    expect(line({ mode: "board", live: null })).toBe("▲ FORWARD");
  });

  test("typed: the measured speed without a spread", () => {
    expect(line({ mode: "manual" }, { var_text: "±18,000" })).toBe("▲ FORWARD · measured 900,000");
  });

  test("only what is known", () => {
    expect(line({ mode: "manual", meas_mms: null }, { spd_text: "—" })).toBe("▲ FORWARD");
    cleanup();
    expect(line({ mode: "manual", meas_mms: null, direction: "—" }, { spd_text: "—" })).toBeUndefined();
  });

  test("the measured speed stands once while it differs: in the warning", () => {
    expect(line({ mode: "manual" }, { differs: true })).toBe("▲ FORWARD");
    expect(figure("Belt speed").getByRole("status")).toHaveTextContent("measured 900,000 · DIFFERS");
    cleanup();
    expect(line({ mode: "board", live: [260, 5] }, { differs: true, var_text: "±18,000" })).toBe("▲ FORWARD · board 936,000 ±18,000");
  });
});

test("the height card shows the peak in its colour, the mean and the share occupied", () => {
  useApp.setState({ range: [0, 800] });
  const snap = show((s) => {
    s.unit = "mm";
    s.palette = "CLASSIC";
  });
  const t = snap.kpis.texts;
  const height = figure("Height");
  expect(height.getAllByRole("term").map((e) => e.textContent)).toEqual(["Peak", "Mean", "Occupied"]);
  expect(height.getAllByRole("definition").map((e) => e.textContent)).toEqual([
    `${t.peak} mm`, `${t.mean} mm`, `${t.occupied} %`,
  ]);
  const peak = () => height.getByText(t.peak).style.color;
  const full = peak();
  expect(full).not.toBe("");
  expect(height.getByText(t.mean).style.color).toBe("");
  // The colour is that of the applied range.
  act(() => useApp.setState({ range: [0, 400] }));
  expect(peak()).not.toBe(full);
});

test("the peak's colour is the palette's at its height, clamped to the range", () => {
  // CLASSIC at 0.72 and at its upper end.
  expect(peakColour("CLASSIC", 576, 0, 800, "dark")).toBe("#f1d23a");
  expect(peakColour("CLASSIC", 676, 100, 900, "dark")).toBe("#f1d23a");
  expect(peakColour("THERMAL", 2000, 0, 800, "dark")).toBe("#fff6c8");
  // An empty range has no share.
  expect(peakColour("CLASSIC", 5, 5, 5, "light")).toMatch(/^#[0-9a-f]{6}$/);
});

test.each(["dark", "light"] as const)("the peak reads on the %s card at every height", (theme) => {
  for (const palette of ["THERMAL", "CLASSIC", "BLUE"] as const) {
    for (let mm = 0; mm <= 800; mm += 25) {
      const colour = peakColour(palette, mm, 0, 800, theme);
      expect(contrastRatio(colour, TOKENS[theme].surface), `${palette} at ${mm}`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

test("reset asks first and then resets", async () => {
  show();
  render(<Dialog />);
  const invoke = vi.spyOn(backend(), "invoke");

  fireEvent.click(figure(/^Total since/).getByRole("button", { name: "Reset" }));
  const dialog = within(screen.getByRole("alertdialog", { name: "Reset the total" }));
  expect(dialog.getByText("The counted total starts again from zero.")).toBeInTheDocument();
  expect(invoke).not.toHaveBeenCalled();

  fireEvent.click(dialog.getByRole("button", { name: "Reset total" }));
  expect(invoke).toHaveBeenCalledWith("reset_total");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(useApp.getState().toasts).toEqual([]);
});

test("a reset that fails is told once", async () => {
  show();
  render(<Dialog />);
  vi.spyOn(backend(), "invoke").mockRejectedValue("the engine is gone");
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  fireEvent.click(screen.getByRole("button", { name: "Reset total" }));
  await waitFor(() => expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toEqual([["the engine is gone", "bad"]]));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

test("the gear on the speed card opens the speed controls", () => {
  show();
  act(() => figure("Belt speed").getByRole("button", { name: "Speed settings" }).click());
  const menu = within(screen.getByRole("menu", { name: "Speed settings" }));
  for (const name of ["MANUAL", "BOARD", "SENSORS"]) expect(menu.getByRole("button", { name })).toBeInTheDocument();
});
