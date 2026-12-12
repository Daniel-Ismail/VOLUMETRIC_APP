// What panels show per sensor: its colour and the warnings that belong to it.

import type { Warning } from "../backend/types";

/** The text and edge classes of each sensor's colour, S1 first. */
export const SENSOR_TEXT = ["text-s1", "text-s2", "text-s3", "text-s4", "text-s5"] as const;
export const SENSOR_EDGE = ["border-l-s1", "border-l-s2", "border-l-s3", "border-l-s4", "border-l-s5"] as const;

/** The first warning in force for sensor `k` (1-based): no data, blocked zones or a dirty window. */
export function sensorWarning(active: readonly Warning[], k: number): Warning | null {
  const keys = [`no-data:${k}`, `dirty:${k}`, `blocked:${k}`];
  return active.find((w) => keys.includes(w.key)) ?? null;
}

/** The first warning in force among `keys`. */
export function warningOf(active: readonly Warning[], keys: readonly string[]): Warning | null {
  return active.find((w) => keys.includes(w.key)) ?? null;
}
