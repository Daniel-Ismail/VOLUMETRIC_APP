import { act, fireEvent, render, screen } from "@testing-library/react";
import { backend } from "../../backend";
import type { Settings, SettingsReply, TrackHead } from "../../backend/types";
import { PALETTES } from "../../lib/palette";
import { fixtureSnapshot, mockSettings } from "../../panels/testing";
import { useApp } from "../../state/store";
import { TopViewCard } from "./TopViewCard";

afterEach(() => vi.restoreAllMocks());

/** Types `text` into the field labelled `label` and presses Enter. */
function typeInto(label: RegExp, text: string) {
  const box = screen.getByLabelText(label);
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  return box as HTMLInputElement;
}

function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: "View" }));
}

/** Renders the card, its View menu open, with the mock's settings and `patch`; `top` is the applied top (mm). */
async function renderWith(patch: Partial<Settings>, top?: number) {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const settings = await mockSettings(patch);
  useApp.setState({ snapshot: { ...fixtureSnapshot(), palette: settings.palette }, toasts: [] });
  useApp.getState().setSettings(settings);
  useApp.getState().setRange(settings.range[0], top ?? settings.range[1] ?? settings.belt_height);
  render(<TopViewCard />);
  openMenu();
  return settings;
}

test("a TO not above FROM is refused with a message", async () => {
  await renderWith({ units: "mm", range: [100, 600], range_auto: false });
  const invoke = vi.spyOn(backend(), "invoke");

  const box = typeInto(/^To$/, "101");

  expect(invoke).not.toHaveBeenCalled();
  expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toEqual([
    ["colour range: TO must be above FROM", "warn"],
  ]);
  expect(box.value).toBe("600");
});

test("a typed TO turns AUTO off; a typed FROM keeps it", async () => {
  const settings = await renderWith({ units: "cm", range: [0, null], range_auto: true }, 500);
  const reply = (patch: Partial<Settings>): SettingsReply => ({
    settings: { ...settings, ...patch },
    rejected: [],
  });
  const invoke = vi
    .spyOn(backend(), "invoke")
    .mockImplementation(async (_cmd, args) => reply((args as { patch: Partial<Settings> }).patch) as never);

  typeInto(/^To$/, "40");
  expect(invoke).toHaveBeenLastCalledWith("settings_set", {
    patch: { range: [0, 400], range_auto: false },
  });

  useApp.getState().setSettings({ ...settings, range_auto: true });
  typeInto(/^From$/, "5");
  expect(invoke).toHaveBeenLastCalledWith("settings_set", { patch: { range: [50, null] } });
});

test("the top view menu changes the palette and the range", async () => {
  await renderWith({ palette: "THERMAL", range: [0, 600], range_auto: false });
  const invoke = vi.spyOn(backend(), "invoke").mockResolvedValue({ settings: useApp.getState().settings, rejected: [] });

  const items = screen.getAllByRole("menuitemcheckbox");
  expect(items.map((i) => [i.textContent, i.getAttribute("aria-checked")])).toEqual([
    ["THERMAL", "true"],
    ["CLASSIC", "false"],
    ["BLUE", "false"],
    ["Auto (by theme)", "false"],
  ]);
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "CLASSIC" }));
  expect(invoke).toHaveBeenLastCalledWith("settings_set", { patch: { palette: "CLASSIC" } });
  expect(screen.queryByRole("menu")).toBeNull();
  await act(async () => {});

  openMenu();
  typeInto(/^To$/, "400");
  expect(invoke).toHaveBeenLastCalledWith("settings_set", { patch: { range: [0, 400], range_auto: false } });
  await act(async () => {});

  invoke.mockResolvedValue("load centre set");
  fireEvent.click(screen.getByRole("menuitem", { name: "Set centre" }));
  expect(invoke).toHaveBeenLastCalledWith("set_centre");
  await act(async () => {});
  expect(useApp.getState().toasts).toEqual([]);
});

test.each([
  ["THERMAL", "THERMAL"],
  ["CLASSIC", "CLASSIC"],
  ["BLUE", "BLUE"],
  ["Auto (by theme)", "AUTO"],
])("the item %s sends its palette", async (name, palette) => {
  await renderWith({});
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name }));
  expect(invoke.mock.calls).toEqual([["settings_set", { patch: { palette } }]]);

  // No second choice until the settings are back.
  openMenu();
  expect(screen.getByRole("menuitemcheckbox", { name: "CLASSIC" })).toBeDisabled();
});

test("Auto keeps its top when switched off and takes no second click", async () => {
  await renderWith({ range: [0, null], range_auto: true }, 500);
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));
  const auto = screen.getByRole("button", { name: "Auto ON" });
  fireEvent.click(auto);
  fireEvent.click(auto);
  expect(auto).toBeDisabled();
  expect(invoke.mock.calls).toEqual([["settings_set", { patch: { range_auto: false, range: [0, 500] } }]]);
});

test("a failed Set centre is told", async () => {
  await renderWith({});
  vi.spyOn(backend(), "invoke").mockRejectedValue("the engine is gone");
  fireEvent.click(screen.getByRole("menuitem", { name: "Set centre" }));
  await act(async () => {});
  expect(useApp.getState().toasts.map((t) => [t.text, t.tone])).toEqual([["the engine is gone", "bad"]]);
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
  const line = screen.getByText(`${text} · swing ±20 · limits wander 50 · wobble 30`);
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
  expect(screen.getByText("centred · swing ±2.0 · limits wander 5.0 · wobble 3.0")).toBeInTheDocument();
});

test.each(["wander", "wobble"])("a %s warning stands on the card", async (key) => {
  await renderWith({});
  const snap = fixtureSnapshot();
  const active = [{ key, text: `BELT ${key.toUpperCase()} warning`, tone: "bad" as const, since_ms: 0 }];
  act(() => useApp.setState({ snapshot: { ...snap, warnings: { ...snap.warnings, active } } }));
  expect(screen.getByRole("status")).toHaveTextContent(`BELT ${key.toUpperCase()} warning`);
});
