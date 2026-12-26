import { act, render, screen, within } from "@testing-library/react";
import type { Snapshot } from "../backend/types";
import { followTheme, TOKENS } from "../lib/theme";
import { useApp } from "../state/store";
import { ColourBar, colourBarTicks, drawTopView, TopViewMap } from "./TopView";
import { fixtureSnapshot, mockSettings } from "./testing";

/** Every stroke colour set on a recording context, in order. */
const strokeStyles: string[] = [];

/** A 2D context that records the calls made on it. */
function recordingContext(height = 400) {
  const calls: { name: string; args: unknown[] }[] = [];
  const target: Record<string | symbol, unknown> = {
    canvas: { width: 600, height },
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

  expect(() => drawTopView(ctx, snap, "THERMAL", 0, 800, "mm", "dark")).not.toThrow();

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

test.each([
  [400, 3],
  [64, 3],
  [48, 0],
])("on a map %i px high %i sensor centres are marked", (height, marks) => {
  const { ctx, named } = recordingContext(height);
  drawTopView(ctx, fixtureSnapshot(), "THERMAL", 0, 800, "mm", "dark");
  // A mark's level stroke is 8 px long.
  const starts = named("moveTo").map((c) => c.args as number[]);
  const level = named("lineTo").filter((c, i) => {
    const [x, y] = c.args as number[];
    return y === starts[i][1] && Math.abs(x - starts[i][0] - 8) < 1e-6;
  });
  expect(level).toHaveLength(marks);
  // The names stay.
  expect(named("fillText").map((c) => c.args[0])).toEqual(expect.arrayContaining(["S1", "S2", "S3"]));
});

test("drawTopView outlines the blocked zones", () => {
  const snap = fixtureSnapshot();
  const blocked = new Uint8Array(snap.arrays.blocked.length);
  blocked[0] = 1;
  blocked[blocked.length - 1] = 1;
  snap.arrays.blocked = blocked;
  snap.track = { ...snap.track, offset_mm: null };
  const { ctx, named } = recordingContext();

  drawTopView(ctx, snap, "CLASSIC", 0, 800, "mm", "dark");

  expect(named("fillRect")).toHaveLength(covered(snap));
  expect(named("strokeRect")).toHaveLength(snap.n + 2);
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
    render(<TopViewMap />);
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

test("the colour bar's ticks are the ends, the middle and the quarters in the display unit", () => {
  expect(colourBarTicks(0, 800, "mm")).toEqual(["0", "200", "400", "600", "800"]);
  expect(colourBarTicks(0, 800, "cm")).toEqual(["0.0", "20.0", "40.0", "60.0", "80.0"]);
  expect(colourBarTicks(100, 500, "mm")).toEqual(["100", "200", "300", "400", "500"]);
});

test("the colour bar shows its ticks, the unit, and AUTO while the range follows the load", async () => {
  const settings = await mockSettings({ units: "cm", range_auto: true });
  useApp.setState({ snapshot: fixtureSnapshot() });
  useApp.getState().setSettings(settings);
  useApp.getState().setRange(0, 800);
  render(<ColourBar />);

  const bar = within(screen.getByRole("group", { name: "object height (cm)" }));
  for (const t of ["0.0", "20.0", "40.0", "60.0", "80.0", "cm"]) expect(bar.getByText(t)).toBeInTheDocument();
  const badge = bar.getByText("AUTO");
  expect(bar.getByTitle("the range follows the load")).toContainElement(badge);

  act(() => useApp.getState().setSettings({ ...settings, range_auto: false }));
  expect(bar.queryByText("AUTO")).toBeNull();
});
