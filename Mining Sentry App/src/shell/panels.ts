// Opening, raising and closing panels, and where each one goes in the dock. Panels and the
// shell call these; the Layout registers the dock they act on.

import type { AddPanelOptions, DockviewApi } from "dockview-react";
import { PANEL_TITLES, type PanelId } from "../panels/ids";
import { useApp } from "../state/store";

/** Where the layout is kept between runs. */
export const LAYOUT_KEY = "layout.v1";

/** The panels open at first start, in the order they are placed. */
export const DEFAULT_PANELS: readonly PanelId[] = [
  "view3d", "topview", "profile", "kpis", "raw", "tare", "belt",
];

/** Share of the width the 3D view takes and of the height the bottom tabs take. */
const VIEW3D_WIDTH = 0.6;
const TABS_HEIGHT = 0.32;
/**
 * Height of the KEY FIGURES group with its tab (px): the figures, the volume row and the
 * sensor cards, whose warnings must be in sight. The top view and the profile above it keep
 * at least their own minimum each.
 */
const KPIS_HEIGHT = 344;
const RIGHT_MIN_HEIGHT = 200;

/** Panels that open as a floating group, with their size (px). */
const FLOATING: Partial<Record<PanelId, { width: number; height: number }>> = {
  dashboard: { width: 1280, height: 592 },
  spike: { width: 1200, height: 576 },
  export: { width: 720, height: 416 },
  settings: { width: 560, height: 520 },
  connection: { width: 560, height: 480 },
  filter: { width: 560, height: 440 },
};

type Direction = "left" | "right" | "above" | "below" | "within";

/** Where a docked panel goes back to: beside the first of these that is open, else the edge. */
const HOMES: Partial<Record<PanelId, { near: [PanelId, Direction][]; edge: Direction }>> = {
  view3d: { near: [["raw", "above"], ["topview", "left"]], edge: "left" },
  topview: { near: [["profile", "above"], ["kpis", "above"], ["view3d", "right"]], edge: "right" },
  profile: { near: [["topview", "below"], ["kpis", "above"], ["view3d", "right"]], edge: "right" },
  kpis: { near: [["profile", "below"], ["topview", "below"], ["view3d", "right"]], edge: "right" },
  raw: { near: [["tare", "within"], ["belt", "within"], ["view3d", "below"]], edge: "below" },
  tare: { near: [["raw", "within"], ["belt", "within"], ["view3d", "below"]], edge: "below" },
  belt: { near: [["raw", "within"], ["tare", "within"], ["view3d", "below"]], edge: "below" },
};

/** The dock while a Layout shows it. */
let dock: DockviewApi | null = null;

/**
 * The Layout registers its dock here when it links it and passes null when it unlinks; a
 * null from an old dock (`from`) leaves a newer one in place.
 */
export function setDock(api: DockviewApi | null, from?: DockviewApi) {
  if (api !== null || from === undefined || dock === from) dock = api;
}

/** Where `id` goes when it is added: floating, beside its neighbours, or at its edge. */
export function placement(api: DockviewApi, id: PanelId): AddPanelOptions {
  const base = { id, component: id, title: PANEL_TITLES[id] };
  const size = FLOATING[id];
  if (size) {
    const x = Math.max(0, Math.round((api.width - size.width) / 2));
    const y = Math.max(0, Math.round((api.height - size.height) / 3));
    return { ...base, floating: { ...size, x, y } };
  }
  const home = HOMES[id] ?? { near: [], edge: "right" as Direction };
  for (const [ref, direction] of home.near) {
    if (api.getPanel(ref)) return { ...base, position: { referencePanel: ref, direction } };
  }
  return { ...base, position: { direction: home.edge as Exclude<Direction, "within"> } };
}

/** Adds `id` where it belongs, or brings it to the front if it is open. */
function show(api: DockviewApi, id: PanelId) {
  const open = api.getPanel(id);
  if (open) open.api.setActive();
  else api.addPanel(placement(api, id));
}

/** Places the default panels and sizes the 3D view and the bottom tabs. */
export function buildDefault(api: DockviewApi) {
  for (const id of DEFAULT_PANELS) api.addPanel(placement(api, id));
  api.getPanel("raw")?.api.setActive();
  api.getPanel("view3d")?.group.api.setSize({ width: Math.round(api.width * VIEW3D_WIDTH) });
  api.getPanel("raw")?.group.api.setSize({ height: Math.round(api.height * TABS_HEIGHT) });
  const kpis = Math.max(RIGHT_MIN_HEIGHT, Math.min(KPIS_HEIGHT, api.height - 2 * RIGHT_MIN_HEIGHT));
  const share = Math.round((api.height - kpis) / 2);
  api.getPanel("topview")?.group.api.setSize({ height: share });
  api.getPanel("profile")?.group.api.setSize({ height: share });
  api.getPanel("kpis")?.group.api.setSize({ height: kpis });
}

/** Opens `id`, or brings it to the front when it is open already. */
export function openPanel(id: PanelId) {
  useApp.getState().openPanel(id);
  if (dock) show(dock, id);
}

/** Closes `id` when it is the panel in front, else opens it or brings it to the front. */
export function togglePanel(id: PanelId) {
  if (dock?.getPanel(id)?.api.isActive) useApp.getState().closePanel(id);
  else openPanel(id);
}

/** Forgets the saved layout and puts the default one back. */
export function resetLayout() {
  if (!dock) return;
  localStorage.removeItem(LAYOUT_KEY);
  dock.clear();
  buildDefault(dock);
}
