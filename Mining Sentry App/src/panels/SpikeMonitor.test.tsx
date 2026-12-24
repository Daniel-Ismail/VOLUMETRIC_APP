import { act, fireEvent, getDefaultNormalizer, render, screen } from "@testing-library/react";
import { backend } from "../backend";
import { mockBackend } from "../backend/mock";
import type { SpikeData } from "../backend/types";
import { useApp } from "../state/store";
import { SpikeMonitor, spikeColor } from "./SpikeMonitor";
import { Heatmap } from "./spike/Heatmap";

/** Texts as written, space for space. */
const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

const SUBTITLE =
  "counted on every frame, also while the filter is OFF  ·  filter ON  ·  MAX HEIGHT 680 mm  ·  SPIKE 120 mm  ·  CONFIRM 3  ·  counters reset";

/** Two sensors of 4×4 zones, as the engine publishes them. */
const DATA: SpikeData = {
  tiles: [
    { name: "ZONES CHECKED", value: "12,800", hint: "400 frames since 10:15:00", tone: "ink" },
    { name: "TOO HIGH", value: "3", hint: "above MAX HEIGHT", tone: "bad" },
    { name: "LONE SPIKES", value: "17", hint: "above all neighbours", tone: "bad" },
    { name: "CONFIRMED REAL", value: "2", hint: "lone, but repeated", tone: "ink" },
    { name: "OUTLIER SHARE", value: "0.16", hint: "% of zones  ·  removed", tone: "ink" },
    { name: "RIGHT NOW", value: "0.4", hint: "outliers / s, last 5 s", tone: "ink" },
  ],
  heatmaps: [1, 2].map((sensor) => ({
    sensor,
    res: 4,
    hits: Array.from({ length: 16 }, (_, i) => (i === 5 ? 6 : 0)),
    max_text: "max 6 in one zone",
    text: `200 frames  ·  0.16 %\ntoo high ${sensor}  ·  lone 9`,
  })),
  vmax: 6,
  history: {
    x: Array.from({ length: 120 }, (_, i) => i - 119),
    high: Array.from({ length: 120 }, () => 0),
    lone: Array.from({ length: 120 }, (_, i) => (i % 9 === 0 ? 1 : 0)),
  },
  excess: { x: Array.from({ length: 60 }, (_, i) => i * 20 + 10), y: Array.from({ length: 60 }, (_, i) => (i === 7 ? 4 : null)) },
  excess_line: { x: 120, label: "  SPIKE 120 mm  →  removed" },
  heights: { x: Array.from({ length: 400 }, (_, i) => i * 20 + 10), y: Array.from({ length: 400 }, (_, i) => (i < 30 ? 50 : null)) },
  heights_range: [0, 800],
  heights_line: { x: 680, label: "MAX HEIGHT 680 mm  " },
  subtitle: SUBTITLE,
  note: "counters reset",
};

const TILES = ["ZONES CHECKED", "TOO HIGH", "LONE SPIKES", "CONFIRMED REAL", "OUTLIER SHARE", "RIGHT NOW"];

beforeEach(() => {
  useApp.setState({ toasts: [] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/**
 * Answers `spike_data` with DATA and `cmd` with `reply` (a rejection when `fails`), held until
 * the returned release is called; every other command as the mock.
 */
function answer(cmd?: string, reply?: unknown, fails = false) {
  const b = backend();
  const real = b.invoke.bind(b);
  let release = () => {};
  const invoke = vi.spyOn(b, "invoke").mockImplementation((name: string, args?: Record<string, unknown>) => {
    if (name === "spike_data") return Promise.resolve(DATA as never);
    if (name === cmd)
      return new Promise<never>((resolve, reject) => {
        release = () => (fails ? reject(reply) : resolve(reply as never));
      });
    return real(name, args);
  });
  return { invoke, release: () => release() };
}

const toasts = () => useApp.getState().toasts.map((t) => [t.text, t.tone]);

test("renders the tiles and heat maps from the data", async () => {
  answer();
  render(<SpikeMonitor />);

  expect(await screen.findByText(SUBTITLE, exact)).toBeInTheDocument();
  DATA.tiles.forEach((tile, i) => {
    const group = screen.getByRole("group", { name: TILES[i] });
    expect(group).toHaveTextContent(tile.value);
    expect(group).toHaveTextContent(tile.hint, { normalizeWhitespace: false });
  });
  expect(screen.getAllByRole("img", { name: /^S\d outliers per zone$/ })).toHaveLength(DATA.heatmaps.length);
  expect(screen.getAllByText("max 6 in one zone")).toHaveLength(2);
  expect(screen.getByText("200 frames  ·  0.16 %\ntoo high 2  ·  lone 9", exact)).toBeInTheDocument();
  for (const title of ["SPIKE MONITOR", "WHERE THEY HAPPEN", "OUTLIERS PER SECOND", "HOW FAR ZONES STICK OUT", "MEASURED HEIGHTS"])
    expect(screen.getByText(title)).toBeInTheDocument();
});

test("spikeColor runs from the panel colour to dark red", () => {
  const panel = "#F5F8FB";
  expect(spikeColor(0, panel)).toBe("#F5F8FB");
  expect(spikeColor(1, panel)).toBe("#9E1B32");
  expect(spikeColor(0.45, panel)).toBe("#F7A23B");
  expect(spikeColor(-1, panel)).toBe("#F5F8FB");
  expect(spikeColor(2, panel)).toBe("#9E1B32");
  expect(spikeColor(Number.POSITIVE_INFINITY, panel)).toBe("#9E1B32");
  expect(spikeColor(Number.NaN, panel)).toBe("#F5F8FB");
});

test("spikeColor starts from the panel colour of the theme in force", () => {
  const root = document.documentElement;
  const before = root.dataset.theme;
  try {
    root.dataset.theme = "dark";
    expect(spikeColor(0)).toBe("#171D26");
    expect(spikeColor(Number.NaN)).toBe("#171D26");
    expect(spikeColor(0.15)).toBe("#FFE9A8");
    expect(spikeColor(1)).toBe("#9E1B32");
    root.dataset.theme = "light";
    expect(spikeColor(0)).toBe("#FFFFFF");
    expect(spikeColor(1)).toBe("#9E1B32");
    expect(spikeColor(0, "#0f141b")).toBe("#0F141B");
  } finally {
    if (before === undefined) delete root.dataset.theme;
    else root.dataset.theme = before;
  }
});

test("RESET COUNTERS calls spike_reset", async () => {
  const { invoke, release } = answer("spike_reset", null);
  render(<SpikeMonitor />);
  await screen.findByText(SUBTITLE, exact);
  const button = screen.getByRole("button", { name: "RESET COUNTERS" });

  fireEvent.click(button);
  fireEvent.click(button);

  expect(button).toBeDisabled();
  expect(invoke.mock.calls.filter(([cmd]) => cmd === "spike_reset")).toHaveLength(1);
  await act(async () => release());
  expect(button).toBeEnabled();
  expect(toasts()).toEqual([["counters reset", "ok"]]);
});

test("SAVE CSV toasts the file it wrote, or why it could not", async () => {
  const saved = answer("export_spike_csv", "C:\\MiningSentry\\exports\\spike_stats_20261213_101500.csv");
  const { unmount } = render(<SpikeMonitor />);
  await screen.findByText(SUBTITLE, exact);
  const button = screen.getByRole("button", { name: "SAVE CSV" });

  fireEvent.click(button);
  expect(button).toBeDisabled();
  await act(async () => saved.release());

  expect(button).toBeEnabled();
  expect(toasts()).toEqual([["spike_stats_20261213_101500.csv", "ok"]]);
  unmount();
  vi.restoreAllMocks();
  useApp.setState({ toasts: [] });

  const failed = answer("export_spike_csv", "could not save: access denied", true);
  render(<SpikeMonitor />);
  await screen.findByText(SUBTITLE, exact);
  fireEvent.click(screen.getByRole("button", { name: "SAVE CSV" }));
  await act(async () => failed.release());

  expect(toasts()).toEqual([["could not save: access denied", "bad"]]);
});

test("polls once a second and stops when closed", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const { invoke } = answer();
  const polls = () => invoke.mock.calls.filter(([cmd]) => cmd === "spike_data").length;
  const { unmount } = render(<SpikeMonitor />);
  await screen.findByText(SUBTITLE, exact);
  expect(polls()).toBe(1);

  for (let i = 0; i < 3; i++) await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(polls()).toBe(4);

  unmount();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(polls()).toBe(4);
});

test("the mock zeroes the counters on reset", async () => {
  // A mock of its own, so the shared one keeps no note.
  const mock = mockBackend();
  try {
    await mock.invoke("spike_reset");
    const data = await mock.invoke<SpikeData>("spike_data");

    const [, high, lone, confirmed] = data.tiles;
    expect([high, lone, confirmed].map((t) => t.value)).toEqual(["0", "0", "0"]);
    expect(data.note).toBe("counters reset");
    expect(data.subtitle.endsWith("  ·  counters reset")).toBe(true);
  } finally {
    mock.dispose();
  }
});

test.each([
  ["light", "#FFFFFF"],
  ["dark", "#171D26"],
])("a heat map draws row 0 at the bottom, empty zones in the %s panel colour", (theme, panel) => {
  const root = document.documentElement;
  const before = root.dataset.theme;
  root.dataset.theme = theme;
  onTestFinished(() => {
    if (before === undefined) delete root.dataset.theme;
    else root.dataset.theme = before;
  });
  const cells: [x: number, y: number, colour: string][] = [];
  const ctx = {
    fillStyle: "",
    fillRect(x: number, y: number) {
      cells.push([x, y, this.fillStyle]);
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
  // 2×2 zones: only row 0, column 1 has hits.
  render(<Heatmap map={{ sensor: 1, res: 2, hits: [0, 4, 0, 0], max_text: "max 4 in one zone", text: "" }} vmax={4} />);

  expect(cells).toHaveLength(4);
  expect(cells.filter(([, , c]) => c === "#9E1B32")).toEqual([[1, 1, "#9E1B32"]]);
  expect(cells.filter(([, , c]) => c === panel).map(([x, y]) => [x, y])).toEqual([[0, 1], [0, 0], [1, 0]]);
});
