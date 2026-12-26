import { act, render, screen } from "@testing-library/react";
import type { Settings, TrackHead } from "../../backend/types";
import { PALETTES } from "../../lib/palette";
import { fixtureSnapshot, mockSettings } from "../../panels/testing";
import { useApp } from "../../state/store";
import { TopViewCard } from "./TopViewCard";

afterEach(() => vi.restoreAllMocks());

/** Renders the card with the mock's settings and `patch`; `top` is the applied top (mm). */
async function renderWith(patch: Partial<Settings>, top?: number) {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const settings = await mockSettings(patch);
  useApp.setState({ snapshot: { ...fixtureSnapshot(), palette: settings.palette }, toasts: [] });
  useApp.getState().setSettings(settings);
  useApp.getState().setRange(settings.range[0], top ?? settings.range[1] ?? settings.belt_height);
  render(<TopViewCard />);
  return settings;
}

test("the colour controls stand between the colour bar and the gauge, and no menu is left", async () => {
  await renderWith({ units: "mm" });
  setTrack({ state: "ok", text: "centred" });

  const inOrder = [
    screen.getByRole("group", { name: "object height (mm)" }),
    screen.getByLabelText("From"),
    screen.getByLabelText("To"),
    screen.getByRole("button", { name: /^Auto/ }),
    screen.getByRole("combobox", { name: "Palette" }),
    screen.getByRole("button", { name: "Set centre" }),
    screen.getByRole("img", { name: "Belt tracking" }),
  ];
  for (let i = 1; i < inOrder.length; i++) {
    expect(inOrder[i - 1].compareDocumentPosition(inOrder[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  expect(screen.queryByRole("button", { name: "View" })).toBeNull();
});

test("the tracking's text stands once while there is no warning", async () => {
  await renderWith({ units: "mm" });
  setTrack({ state: "ok", text: "+12 mm right" });
  expect(screen.getAllByText(/\+12 mm right/)).toHaveLength(1);
});

test("with AUTO the colour bar follows the theme", async () => {
  await renderWith({});
  const first = (hex: string) => {
    const v = parseInt(hex.substring(1), 16);
    return `rgb(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255})`;
  };
  const bar = () => (document.querySelector('[style*="linear-gradient"]') as HTMLElement).style.background;
  try {
    act(() => useApp.setState({ resolvedTheme: "light" }));
    expect(bar()).toContain(first(PALETTES.BLUE[0][1]));
    act(() => useApp.setState({ resolvedTheme: "dark" }));
    expect(bar()).toContain(first(PALETTES.THERMAL[0][1]));
  } finally {
    act(() => useApp.setState({ resolvedTheme: "dark" }));
  }
});

/** Puts a track of `patch` into the snapshot. */
function setTrack(patch: Partial<TrackHead>) {
  const snap = fixtureSnapshot();
  act(() => useApp.setState({ snapshot: { ...snap, track: { ...snap.track, ...patch } } }));
}

test.each([
  ["ok", "centred", "text-muted"],
  ["ok", "+12 mm right", "text-muted"],
  ["none", "no load", "text-muted"],
  ["wander", "BELT WANDER 60 mm left", "text-bad"],
  ["wobble", "BELT WOBBLE ±40 mm", "text-bad"],
] as const)("the tracking (%s, %s) stands under the map as a gauge and a line", async (state, text, tone) => {
  await renderWith({ units: "mm" });
  setTrack({ state, text, pp_mm: 40, max_mm: 50, wobble_mm: 30 });

  const gauge = screen.getByRole("img", { name: "Belt tracking" });
  const line = screen.getByText(`${text} · swing ±20 · limits wander 50 · wobble 30 mm`);
  expect(line).toHaveClass(tone);
  expect(gauge.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const bar = screen.getByRole("group", { name: "object height (mm)" });
  expect(bar.compareDocumentPosition(gauge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // Nothing of the tracking is left in the title row.
  const header = screen.getByRole("heading", { name: "From above" }).closest("header")!;
  expect(header).not.toHaveTextContent(text);
});

test("the tracking line follows the display unit", async () => {
  await renderWith({ units: "cm" });
  setTrack({ state: "ok", text: "centred", pp_mm: 40, max_mm: 50, wobble_mm: 30 });
  expect(screen.getByText("centred · swing ±2.0 · limits wander 5.0 · wobble 3.0 cm")).toBeInTheDocument();
});

test.each(["wander", "wobble"])("a %s warning stands on the card", async (key) => {
  await renderWith({});
  const snap = fixtureSnapshot();
  const active = [{ key, text: `BELT ${key.toUpperCase()} warning`, tone: "bad" as const, since_ms: 0 }];
  act(() => useApp.setState({ snapshot: { ...snap, warnings: { ...snap.warnings, active } } }));
  expect(screen.getByRole("status")).toHaveTextContent(`BELT ${key.toUpperCase()} warning`);
});
