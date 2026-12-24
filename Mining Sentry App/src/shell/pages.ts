// The pages of the window, in the sidebar's order, with the digit that opens each.

import { Activity, Bell, History, ScanLine, Settings, Table2, type LucideIcon } from "lucide-react";

export type PageId = "live" | "sensors" | "data" | "history" | "alerts" | "settings";

export interface PageEntry {
  id: PageId;
  title: string;
  key: "1" | "2" | "3" | "4" | "5" | "6";
  icon: LucideIcon;
}

export const PAGES: readonly PageEntry[] = [
  { id: "live", title: "Live", key: "1", icon: Activity },
  { id: "sensors", title: "Sensors", key: "2", icon: ScanLine },
  { id: "data", title: "Data", key: "3", icon: Table2 },
  { id: "history", title: "History", key: "4", icon: History },
  { id: "alerts", title: "Alerts", key: "5", icon: Bell },
  { id: "settings", title: "Settings", key: "6", icon: Settings },
];

export function isPageId(s: string): s is PageId {
  return PAGES.some((p) => p.id === s);
}
