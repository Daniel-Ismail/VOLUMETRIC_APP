// What panels show per sensor: its colour and the warnings that belong to it.

import type { Warning } from "../backend/types";

/** Each sensor's colour, S1 first, for drawings that cannot take a class (canvas, WebGL). */
export const SENSOR_COLORS = ["#6d5df6", "#00a6a6", "#e04e9a", "#3b82f6", "#f59e0b"] as const;

/** The colour of sensor `s` (0-based); the colours repeat after S5. */
export function sensorColor(s: number): string {
  return SENSOR_COLORS[s % SENSOR_COLORS.length];
}

/** The text and edge classes of each sensor's colour, S1 first. */
export const SENSOR_TEXT = ["text-s1", "text-s2", "text-s3", "text-s4", "text-s5"] as const;
export const SENSOR_EDGE = ["border-l-s1", "border-l-s2", "border-l-s3", "border-l-s4", "border-l-s5"] as const;
export const SENSOR_FILL = ["bg-s1", "bg-s2", "bg-s3", "bg-s4", "bg-s5"] as const;

/** The first warning in force for sensor `k` (1-based): no data, blocked zones or a dirty window. */
export function sensorWarning(active: readonly Warning[], k: number): Warning | null {
  return warningOf(active, [`no-data:${k}`, `dirty:${k}`, `blocked:${k}`]);
}

/** The first warning in force among `keys`. */
export function warningOf(active: readonly Warning[], keys: readonly string[]): Warning | null {
  return active.find((w) => keys.includes(w.key)) ?? null;
}
