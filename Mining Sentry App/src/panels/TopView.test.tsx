import { act, render } from "@testing-library/react";
import type { Snapshot } from "../backend/types";
import { followTheme, TOKENS } from "../lib/theme";
import { useApp } from "../state/store";
import { drawTopView, TopViewMap } from "./TopView";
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
