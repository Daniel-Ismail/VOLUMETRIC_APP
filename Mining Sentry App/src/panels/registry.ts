// Which component draws each panel. A panel is registered by putting its component here.

import type { FunctionComponent } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import type { PanelId } from "./ids";
import { Belt } from "./Belt";
import { Connection } from "./Connection";
import { Dashboard } from "./Dashboard";
import { Filter } from "./Filter";
import { KeyFigures } from "./KeyFigures";
import { Placeholder } from "./Placeholder";
import { Profile } from "./Profile";
import { RawData } from "./RawData";
import { Settings } from "./Settings";
import { SpikeMonitor } from "./SpikeMonitor";
import { Tare } from "./Tare";
import { TopView } from "./TopView";
import { View3DPanel } from "./View3DPanel";

export const PANEL_COMPONENTS: Record<PanelId, FunctionComponent<IDockviewPanelProps>> = {
  view3d: View3DPanel,
  topview: TopView,
  profile: Profile,
  kpis: KeyFigures,
  raw: RawData,
  tare: Tare,
  belt: Belt,
  filter: Filter,
  connection: Connection,
  settings: Settings,
  dashboard: Dashboard,
  spike: SpikeMonitor,
  export: Placeholder,
};
