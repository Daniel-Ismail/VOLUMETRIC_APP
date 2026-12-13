import type { DockviewApi } from "dockview-react";
import { PANEL_IDS } from "../panels/ids";
import { buildDefault, placement } from "./panels";

/** A dock of the given height that records the sizes asked of each panel's group. */
function fakeDock(height: number, width = 1440) {
  const sizes: Record<string, { width?: number; height?: number }> = {};
  const panels = new Set<string>();
  const api = {
    width,
    height,
    addPanel: ({ id }: { id: string }) => panels.add(id),
    getPanel: (id: string) =>
      panels.has(id)
        ? {
            api: { setActive() {} },
            group: { api: { setSize: (s: { width?: number; height?: number }) => (sizes[id] = { ...sizes[id], ...s }) } },
          }
        : undefined,
  };
  return { api: api as unknown as DockviewApi, sizes };
}

test("the default layout gives KEY FIGURES the height of its figures, cards included", () => {
  const { api, sizes } = fakeDock(780);
  buildDefault(api);
  expect(sizes.kpis?.height).toBe(344);
  // The top view and the profile share the rest.
  expect(sizes.topview?.height).toBe(218);
  expect(sizes.profile?.height).toBe(218);
});

test("in a short window KEY FIGURES leaves the top view and the profile their share", () => {
  const { api, sizes } = fakeDock(600);
  buildDefault(api);
  expect(sizes.kpis?.height).toBe(200);
  expect(sizes.topview?.height).toBe(200);
  expect(sizes.profile?.height).toBe(200);
});

test("every floating panel fits the dock of the smallest window, 1280 × 720", () => {
  // The dock's area at the minimum window: 1280 × 599; a floating group is not clamped.
  const { api } = fakeDock(599, 1280);
  for (const id of PANEL_IDS) {
    const floating = placement(api, id).floating;
    if (!floating || floating === true) continue;
    expect({ id, fits: floating.width! <= 1280 && floating.height! <= 592 }).toEqual({ id, fits: true });
  }
});
