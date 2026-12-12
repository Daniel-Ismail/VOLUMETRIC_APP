// The panels of the window: their ids and their titles as the viewer names them.

export const PANEL_TITLES = {
  view3d: "3D VIEW",
  topview: "TOP VIEW",
  profile: "CROSS-BELT PROFILE",
  kpis: "KEY FIGURES",
  raw: "RAW DATA",
  tare: "TARE",
  belt: "BELT",
  filter: "OUTLIER FILTER",
  connection: "CONNECTION",
  settings: "SETTINGS",
  dashboard: "BELT DASHBOARD",
  spike: "SPIKE MONITOR",
  export: "EXPORT",
} as const;

export type PanelId = keyof typeof PANEL_TITLES;

export const PANEL_IDS = Object.keys(PANEL_TITLES) as PanelId[];

export function isPanelId(id: string): id is PanelId {
  return Object.hasOwn(PANEL_TITLES, id);
}
