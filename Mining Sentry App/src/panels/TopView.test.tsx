import { act, fireEvent, render, screen } from "@testing-library/react";
import { backend } from "../backend";
import type { Settings, SettingsReply, Snapshot } from "../backend/types";
import { followTheme, TOKENS } from "../lib/theme";
import { PALETTES } from "../lib/palette";
import { useApp } from "../state/store";
import { drawTopView, TopView } from "./TopView";
import { fixtureSnapshot, mockSettings } from "./testing";

/** Every stroke colour set on a recording context, in order. */
const strokeStyles: string[] = [];

/** A 2D context that records the calls made on it. */
function recordingContext() {
  const calls: { name: string; args: unknown[] }[] = [];
  const target: Record<string | symbol, unknown> = {
    canvas: { width: 600, height: 400 },
    measureText: (text: string) => ({ width: 6 * text.length }),
  };
  const ctx = new Proxy(target, {
    get(t, key) {
      if (key in t) return t[key];
      return (...args: unknown[]) => {
        calls.push({ name: String(key), args });
      };
    },
    set(t, key, value) {
      if (key === "strokeStyle") strokeStyles.push(value as string);
      t[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  const named = (name: string) => calls.filter((c) => c.name === name);
  return { ctx, named };
}

function covered(snap: Snapshot): number {
  return Array.from(snap.arrays.surface).filter((v) => !Number.isNaN(v)).length;
}

afterEach(() => vi.restoreAllMocks());

test("drawTopView paints without throwing", () => {
  const snap = fixtureSnapshot();
  const { ctx, named } = recordingContext();

  expect(() => drawTopView(ctx, snap, "THERMAL", 0, 800)).not.toThrow();

  // One rectangle per covered cell, and the load-centre marker.
  const marker = snap.track.offset_mm === null ? 0 : 1;
  expect(covered(snap)).toBeGreaterThan(0);
  expect(named("fillRect")).toHaveLength(covered(snap) + marker);
  // A dashed footprint per sensor.
  expect(named("strokeRect")).toHaveLength(snap.n);
  expect(named("fillText").map((c) => c.args[0])).toEqual(
    expect.arrayContaining(["S1", "S2", "S3"]),
  );
});

test("drawTopView outlines the blocked zones", () => {
  const snap = fixtureSnapshot();
  const blocked = new Uint8Array(snap.arrays.blocked.length);
  blocked[0] = 1;
  blocked[blocked.length - 1] = 1;
  snap.arrays.blocked = blocked;
  snap.track = { ...snap.track, offset_mm: null };
  const { ctx, named } = recordingContext();

  drawTopView(ctx, snap, "CLASSIC", 0, 800);

  expect(named("fillRect")).toHaveLength(covered(snap));
  expect(named("strokeRect")).toHaveLength(snap.n + 2);
});

/** Types `text` into the field labelled `label` and presses Enter. */
function typeInto(label: RegExp, text: string) {
  const box = screen.getByLabelText(label);
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  return box as HTMLInputElement;
}

/** Renders TOP VIEW with the mock's settings and `patch`; `top` is the applied top (mm). */
async function renderWith(patch: Partial<Settings>, top?: number) {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const settings = await mockSettings(patch);
  useApp.setState({ snapshot: fixtureSnapshot(), toasts: [] });
  useApp.getState().setSettings(settings);
  useApp.getState().setRange(settings.range[0], top ?? settings.range[1] ?? settings.belt_height);
  render(<TopView />);
  return settings;
}

test("a TO not above FROM is refused with a message", async () => {
  await renderWith({ units: "mm", range: [100, 600], range_auto: false });
  const invoke = vi.spyOn(backend(), "invoke");

  const box = typeInto(/^TO$/, "101");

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

  typeInto(/^TO$/, "40");
  expect(invoke).toHaveBeenLastCalledWith("settings_set", {
    patch: { range: [0, 400], range_auto: false },
  });

  useApp.getState().setSettings({ ...settings, range_auto: true });
  typeInto(/^FROM$/, "5");
  expect(invoke).toHaveBeenLastCalledWith("settings_set", { patch: { range: [50, null] } });
});

test("the palette button cycles the palettes", async () => {
  await renderWith({});
  const invoke = vi.spyOn(backend(), "invoke").mockImplementation(() => new Promise(() => {}));

  // AUTO is the last choice: the first one follows it.
  fireEvent.click(screen.getByRole("button", { name: "AUTO" }));

  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { palette: "THERMAL" } });
});

test("with AUTO the button and the colour bar follow the theme", async () => {
  await renderWith({});
  const first = (hex: string) => {
    const v = parseInt(hex.substring(1), 16);
    return `rgb(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255})`;
  };
  const bar = () => (document.querySelector('[style*="linear-gradient"]') as HTMLElement).style.background;
  try {
    act(() => useApp.setState({ resolvedTheme: "light" }));
    expect(screen.getByRole("button", { name: "AUTO" })).toHaveAttribute("title", "follows the theme: BLUE");
    expect(bar()).toContain(first(PALETTES.BLUE[0][1]));
    act(() => useApp.setState({ resolvedTheme: "dark" }));
    expect(screen.getByRole("button", { name: "AUTO" })).toHaveAttribute("title", "follows the theme: THERMAL");
    expect(bar()).toContain(first(PALETTES.THERMAL[0][1]));
  } finally {
    act(() => useApp.setState({ resolvedTheme: "dark" }));
  }
});

test("with the theme set to system, a system flip redraws the map in the new colours", async () => {
  // A system colour scheme the test can flip, and a box that has a size at once.
  let systemDark = true;
  const listeners = new Set<(e: MediaQueryListEvent) => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("dark") && systemDark,
    media: query,
    addEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => listeners.delete(cb),
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe() {
        this.cb([{ contentRect: { width: 600, height: 300 } } as ResizeObserverEntry], this as never);
      }
      disconnect() {}
    },
  );
  const { ctx, named } = recordingContext();
  strokeStyles.length = 0;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
  useApp.setState({ snapshot: fixtureSnapshot(), theme: "system" });
  useApp.getState().setSettings({ ...(await mockSettings()), theme: "system" });
  const stop = followTheme();
  try {
    render(<TopView />);
    // The map was drawn; the grid is its first stroke colour, the theme's line colour.
    expect(named("stroke").length).toBeGreaterThan(0);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(strokeStyles.splice(0)[0]).toBe(TOKENS.dark.line);

    act(() => {
      systemDark = false;
      for (const cb of listeners) cb({ matches: false } as MediaQueryListEvent);
    });

    expect(useApp.getState().resolvedTheme).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(strokeStyles[0]).toBe(TOKENS.light.line);
  } finally {
    stop();
    vi.unstubAllGlobals();
  }
});

test("the palette button and AUTO take no second click until the settings are back", async () => {
  await renderWith({ range_auto: false });
  const invoke = vi.spyOn(backend(), "invoke").mockReturnValue(new Promise(() => {}));

  const palette = screen.getByRole("button", { name: "AUTO" });
  fireEvent.click(palette);
  fireEvent.click(palette);
  const auto = screen.getByRole("button", { name: "AUTO OFF" });
  fireEvent.click(auto);
  fireEvent.click(auto);

  expect(palette).toBeDisabled();
  expect(auto).toBeDisabled();
  expect(invoke.mock.calls).toEqual([
    ["settings_set", { patch: { palette: "THERMAL" } }],
    ["settings_set", { patch: { range_auto: true } }],
  ]);
});
