// The dock: every panel of the window, where it sits, and the layout kept between runs.

import { useEffect, useMemo, useState } from "react";
import {
  DockviewReact,
  themeDark,
  themeLight,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewPanelProps,
  type SerializedDockview,
} from "dockview-react";
import type { FunctionComponent } from "react";
import { PANEL_IDS, isPanelId } from "../panels/ids";
import { PANEL_COMPONENTS } from "../panels/registry";
import { useApp } from "../state/store";
import { buildDefault, LAYOUT_KEY, placement, setDock } from "./panels";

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
    setDock(api);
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
      setDock(null, api);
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
