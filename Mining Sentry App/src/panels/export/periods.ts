// The export periods in the viewer's order: the key the engine takes, the button's title and
// what the period covers.

import type { ExportData } from "../../backend/types";

export type Period = ExportData["period"];

export interface PeriodEntry {
  key: Period;
  title: string;
  description: string;
}

export const PERIODS: readonly PeriodEntry[] = [
  { key: "reset", title: "SINCE RESET", description: "since RESET TOTAL" },
  { key: "hour", title: "LAST HOUR", description: "the last 60 minutes" },
  { key: "today", title: "TODAY", description: "since midnight" },
  { key: "24h", title: "LAST 24 H", description: "the last 24 hours" },
  { key: "all", title: "ALL LOGGED", description: "the whole volume log" },
];
