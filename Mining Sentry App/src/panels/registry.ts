// Which component draws each panel. A panel is registered by putting its component here.

import type { FunctionComponent } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import type { PanelId } from "./ids";
import { Belt } from "./Belt";
import { KeyFigures } from "./KeyFigures";
import { Placeholder } from "./Placeholder";

export const PANEL_COMPONENTS: Record<PanelId, FunctionComponent<IDockviewPanelProps>> = {
  view3d: Placeholder,
  topview: Placeholder,
  profile: Placeholder,
  kpis: KeyFigures,
  raw: Placeholder,
  tare: Placeholder,
  belt: Belt,
  filter: Placeholder,
  connection: Placeholder,
  settings: Placeholder,
  dashboard: Placeholder,
  spike: Placeholder,
  export: Placeholder,
};
