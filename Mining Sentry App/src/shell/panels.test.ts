import type { DockviewApi } from "dockview-react";
import { buildDefault } from "./panels";

/** A dock of the given height that records the sizes asked of each panel's group. */
function fakeDock(height: number) {
  const sizes: Record<string, { width?: number; height?: number }> = {};
  const panels = new Set<string>();
  const api = {
    width: 1440,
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
