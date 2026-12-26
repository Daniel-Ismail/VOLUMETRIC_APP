import { act, fireEvent, getDefaultNormalizer, render, screen, waitFor, within } from "@testing-library/react";
import { backend } from "../../backend";
import type { SpikeData, Warning } from "../../backend/types";
import { clockText } from "../../lib/format";
import { sensorColor } from "../../panels/sensors";
import { fixtureSnapshot, mockSettings } from "../../panels/testing";
import { useApp } from "../../state/store";
import { ActiveWarnings } from "./ActiveWarnings";
import { AlertsPage } from "./AlertsPage";
import { SpikeCards } from "./SpikeCards";

/** Texts as written, space for space. */
const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

const SUBTITLE =
  "counted on every frame, also while the filter is OFF  ·  filter ON  ·  MAX HEIGHT 680 mm  ·  SPIKE 120 mm  ·  CONFIRM 3";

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
  history: { x: [-1, 0], high: [0, 0], lone: [0, 1] },
  excess: { x: [10, 30], y: [4, null] },
  excess_line: { x: 120, label: "  SPIKE 120 mm  →  removed" },
  heights: { x: [10, 30], y: [50, null] },
  heights_range: [0, 800],
  heights_line: { x: 680, label: "MAX HEIGHT 680 mm  " },
  subtitle: SUBTITLE,
  note: "",
};
const FIGURES = ["Zones checked", "Too high", "Lone spikes", "Confirmed real", "Outlier share", "Right now"];

beforeEach(async () => {
  localStorage.clear();
  useApp.setState({ snapshot: null, toasts: [], maximised: {}, page: "alerts" });
  useApp.getState().setSettings(await mockSettings());
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const toasts = () => useApp.getState().toasts.map((t) => [t.text, t.tone]);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

function inForce(active: Warning[]) {
  const snap = fixtureSnapshot();
  useApp.setState({ snapshot: { ...snap, warnings: { ...snap.warnings, active } } });
}

/** Answers `spike_data` with DATA and the commands of `replies`; every other one as the mock. */
function answer(replies: Record<string, () => Promise<unknown>> = {}) {
  const b = backend();
  const real = b.invoke.bind(b);
  return vi.spyOn(b, "invoke").mockImplementation((name, args) => {
    if (name === "spike_data") return Promise.resolve(DATA as never);
    return (name in replies ? replies[name]() : real(name, args)) as Promise<never>;
  });
}

test("active warnings list the snapshot's keys with their start", () => {
  const began = new Date(2026, 11, 24, 9, 41, 5).getTime();
  const noSpeed = "BELT SPEED NOT SET  ·  nothing is counted";
  inForce([
    { key: "no-speed", text: noSpeed, tone: "warn", since_ms: began },
    { key: "no-data:2", text: "S2 ● NO DATA 4s", tone: "bad", since_ms: began + 60_000 },
  ]);
  render(<ActiveWarnings />);
  const card = within(screen.getByRole("region", { name: "Warnings now" }));

  // The newest stands first.
  const [noData, speed, ...rest] = within(card.getByRole("list")).getAllByRole("listitem");
  expect(rest).toEqual([]);
  expect(noData).toHaveTextContent("S2 ● NO DATA 4s");
  expect(noData).toHaveTextContent(`since ${clockText(began + 60_000)}`);
  expect(noData).toHaveClass("bg-bad-face", "text-bad");
  expect(noData.querySelector("[data-sensor]")).toHaveStyle({ background: sensorColor(1, "dark") });
  expect(within(speed).getByText(noSpeed, exact)).toBeInTheDocument();
  expect(speed).toHaveTextContent("since 09:41:05");
  expect(speed).toHaveClass("bg-warn-face", "text-warn");
  expect(speed.querySelector("[data-sensor]")).toBeNull();
  expect(card.queryByText("No warnings")).toBeNull();

  act(() => inForce([]));
  expect(card.queryByRole("list")).toBeNull();
  expect(card.getByText("No warnings")).toHaveClass("text-ok");
});

test("before the first snapshot nothing is said about warnings", () => {
  render(<ActiveWarnings />);
  expect(screen.queryByText("No warnings")).toBeNull();
  expect(screen.getByText("WAITING FOR DATA")).toBeInTheDocument();
});

test("the spike cards show the monitor's figures, maps and charts", async () => {
  answer();
  render(<SpikeCards />);
  expect(await screen.findByText(SUBTITLE, exact)).toBeInTheDocument();
  DATA.tiles.forEach((tile, i) => {
    const group = screen.getByRole("group", { name: FIGURES[i] });
    expect(group).toHaveTextContent(tile.value);
    expect(group).toHaveTextContent(tile.hint, { normalizeWhitespace: false });
  });
  const maps = within(screen.getByRole("region", { name: "Where they happen" }));
  expect(maps.getAllByRole("img").map((el) => el.getAttribute("aria-label"))).toEqual([
    "S1 outliers per zone", "S2 outliers per zone",
  ]);
  expect(maps.getAllByText("max 6 in one zone")).toHaveLength(2);
  expect(maps.getByText("200 frames  ·  0.16 %\ntoo high 2  ·  lone 9", exact)).toBeInTheDocument();
  for (const name of ["HOW FAR ZONES STICK OUT chart", "MEASURED HEIGHTS chart", "OUTLIERS PER SECOND chart"]) {
    expect(screen.getByRole("img", { name })).toBeInTheDocument();
  }
});

test("spike cards keep the monitor's commands", async () => {
  const path = "C:\\MiningSentry\\exports\\spike_stats_20261213_101500.csv";
  let release = () => {};
  const exports = [Promise.resolve(path), Promise.reject("could not save: access denied")];
  exports[1].catch(() => {});
  const invoke = answer({
    spike_reset: () => new Promise((resolve) => (release = () => resolve(null))),
    export_spike_csv: () => exports.shift()!,
  });
  render(<SpikeCards />);
  await screen.findByText(SUBTITLE, exact);

  press("Reset counters");
  press("Reset counters");
  expect(screen.getByRole("button", { name: "Reset counters" })).toBeDisabled();
  expect(invoke.mock.calls.filter(([cmd]) => cmd === "spike_reset")).toHaveLength(1);
  await act(async () => release());
  expect(screen.getByRole("button", { name: "Reset counters" })).toBeEnabled();
  expect(toasts()).toEqual([["counters reset", "ok"]]);

  press("Export CSV");
  await waitFor(() => expect(toasts()[1]).toEqual([path, "ok"]));
  await waitFor(() => expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled());
  press("Export CSV");
  await waitFor(() => expect(toasts()[2]).toEqual(["could not save: access denied", "bad"]));
});

test("the spike figures are read once a second while the page is open", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const invoke = answer();
  const polls = () => invoke.mock.calls.filter(([cmd]) => cmd === "spike_data").length;
  const { unmount } = render(<AlertsPage />);
  await screen.findByText(SUBTITLE, exact);
  expect(polls()).toBe(1);
  for (let i = 0; i < 3; i++) await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(polls()).toBe(4);
  unmount();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(polls()).toBe(4);
});

test("a maximised card hides the others; nothing can be closed", async () => {
  answer();
  inForce([]);
  render(<AlertsPage />);
  await screen.findByText(SUBTITLE, exact);
  await screen.findByText(/^Showing/);
  const cards = ["Warnings now", "Past warnings", "Spike monitor", "Where they happen", "Histograms", "Outliers per second"].map(
    (name) => screen.getByRole("region", { name }),
  );
  expect(screen.queryByRole("button", { name: /close/i })).toBeNull();
  press("Maximise Where they happen");
  expect(useApp.getState().maximised.alerts).toBe("spike-maps");
  expect(cards.map((c) => c.classList.contains("hidden"))).toEqual([true, true, true, false, true, true]);
  press("Restore");
  expect(cards.every((c) => !c.classList.contains("hidden"))).toBe(true);
});

test("Open in a window opens the page's window", async () => {
  const invoke = answer({ open_page_window: () => Promise.resolve(null) });
  render(<AlertsPage />);
  await screen.findByText(SUBTITLE, exact);
  press("Open in a window");
  expect(invoke.mock.calls.filter(([cmd]) => cmd === "open_page_window")).toEqual([["open_page_window", { page: "alerts" }]]);
  await waitFor(() => expect(screen.getByRole("button", { name: "Open in a window" })).toBeEnabled());
  expect(toasts()).toEqual([]);
});
