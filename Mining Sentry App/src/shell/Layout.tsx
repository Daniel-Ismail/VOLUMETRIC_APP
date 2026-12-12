// The dock: every panel of the window, where it sits, and the layout kept between runs.

import { useEffect, useMemo, useState } from "react";
import {
  DockviewReact,
  themeDark,
  themeLight,
  type AddPanelOptions,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewPanelProps,
  type SerializedDockview,
} from "dockview-react";
import type { FunctionComponent } from "react";
import { PANEL_IDS, PANEL_TITLES, isPanelId, type PanelId } from "../panels/ids";
import { PANEL_COMPONENTS } from "../panels/registry";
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

/** Panels that open as a floating group, with their size (px). */
const FLOATING: Partial<Record<PanelId, { width: number; height: number }>> = {
  dashboard: { width: 1040, height: 600 },
  spike: { width: 940, height: 570 },
  export: { width: 720, height: 380 },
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

function placement(api: DockviewApi, id: PanelId): AddPanelOptions {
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

function buildDefault(api: DockviewApi) {
  for (const id of DEFAULT_PANELS) api.addPanel(placement(api, id));
  api.getPanel("raw")?.api.setActive();
  api.getPanel("view3d")?.group.api.setSize({ width: Math.round(api.width * VIEW3D_WIDTH) });
  api.getPanel("raw")?.group.api.setSize({ height: Math.round(api.height * TABS_HEIGHT) });
}

/** The saved layout, or false when there is none or it does not fit these panels. */
function restore(api: DockviewApi): boolean {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return false;
    const saved = JSON.parse(raw) as SerializedDockview;
    if (!Object.keys(saved.panels ?? {}).every(isPanelId)) return false;
    api.fromJSON(saved);
    return api.panels.length > 0;
  } catch {
    api.clear();
    return false;
  }
}

function save(api: DockviewApi) {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(api.toJSON()));
  } catch {
    // A full or blocked storage only costs the layout at the next start.
  }
}

/** Makes the dock show exactly the panels the store lists. */
function follow(api: DockviewApi, wanted: readonly string[]) {
  for (const id of wanted) if (isPanelId(id) && !api.getPanel(id)) api.addPanel(placement(api, id));
  for (const p of [...api.panels]) if (!wanted.includes(p.id)) p.api.close();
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

/** Each panel inside the frame that gives it the theme's face and scrolls it. */
function framed(Inner: FunctionComponent<IDockviewPanelProps>): FunctionComponent<IDockviewPanelProps> {
  return function PanelFrame(props) {
    return (
      <div className="h-full overflow-auto bg-panel text-ink">
        <Inner {...props} />
      </div>
    );
  };
}

export function Layout({ dark }: { dark: boolean }) {
  const components = useMemo(
    () => Object.fromEntries(PANEL_IDS.map((id) => [id, framed(PANEL_COMPONENTS[id])])),
    [],
  );

  const [api, setApi] = useState<DockviewApi | null>(null);

  // Building the layout happens once per dock instance. Under strict mode the dock keeps its
  // instance across the second mount and does not call onReady again.
  function onReady({ api }: DockviewReadyEvent) {
    if (!restore(api)) buildDefault(api);
    setApi(api);
  }

  // The links between the dock and the store are made on every mount and undone on every
  // unmount, so a second mount links them again.
  useEffect(() => {
    if (!api) return;
    dock = api;
    useApp.setState({ openPanels: api.panels.map((p) => p.id) });
    const links = [
      api.onDidAddPanel((p) => useApp.getState().openPanel(p.id)),
      api.onDidRemovePanel((p) => useApp.getState().closePanel(p.id)),
      api.onDidLayoutChange(() => save(api)),
    ];
    const unfollow = useApp.subscribe((s, before) => {
      if (s.openPanels !== before.openPanels) follow(api, s.openPanels);
    });
    return () => {
      unfollow();
      for (const link of links) link.dispose();
      if (dock === api) dock = null;
    };
  }, [api]);

  return (
    <DockviewReact
      className="h-full"
      components={components}
      onReady={onReady}
      theme={dark ? themeDark : themeLight}
    />
  );
}
