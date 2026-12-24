import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { backend } from "../../backend";
import type { Snapshot } from "../../backend/types";
import { fixtureSnapshot, mockSettings } from "../../panels/testing";
import { Dialog } from "../../shell/Dialog";
import { useApp } from "../../state/store";
import { FigureStrip } from "./FigureStrip";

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

test("the four figures show the fixture's texts", () => {
  const snap = show((s) => {
    s.speed = { ...s.speed, mode: "manual", used_mms: 260, direction: "▲ FORWARD" };
    s.kpis.texts = { ...s.kpis.texts, flow: "1,974" };
    s.unit = "mm";
    s.tbase = "h";
    s.totals = { ...s.totals, live_s: 3 * 3600 + 41 * 60, since_wall_ms: s.wall_ms };
  });
  const t = snap.kpis.texts;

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
  expect(speed.getByTitle("FORWARD")).toHaveTextContent("▲");

  const total = figure(/^Total since \d\d:\d\d$/);
  expect(total.getByText(snap.belt.total.value)).toBeInTheDocument();
  expect(total.getByText("3 h 41 min")).toBeInTheDocument();
  expect(total.getByText(/^Peak/).closest("p")).toHaveTextContent(`Peak ${t.peak} mm · Mean ${t.mean} mm · Occupied ${t.occupied} %`);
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
    "Volume on the belt", "Flow", "Belt speed", "Total",
  ]);
  expect(screen.getAllByText("—")).toHaveLength(4);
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
  expect(figure(/^Total since/).getByText("m³ · 20.2 t")).toBeInTheDocument();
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
