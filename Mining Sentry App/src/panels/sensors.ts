// What panels show per sensor: its colour and the warnings that belong to it.

import type { Warning } from "../backend/types";
import { TOKENS } from "../lib/theme";
import type { ResolvedTheme } from "../state/store";

/** The colours of S1 to S5 in `theme`. */
function sensorColours(theme: ResolvedTheme): string[] {
  const { s1, s2, s3, s4, s5 } = TOKENS[theme];
  return [s1, s2, s3, s4, s5];
}

/** Each sensor's colour per theme, S1 first, for drawings that cannot take a class (canvas, WebGL). */
export const SENSOR_COLORS: Record<ResolvedTheme, string[]> = {
  light: sensorColours("light"),
  dark: sensorColours("dark"),
};

/** The colour of sensor `s` (0-based) in `theme`; the colours repeat after S5. */
export function sensorColor(s: number, theme: ResolvedTheme): string {
  const colours = SENSOR_COLORS[theme];
  return colours[s % colours.length];
}

/** The text, edge and fill classes of each sensor's colour, S1 first; they follow the theme. */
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
