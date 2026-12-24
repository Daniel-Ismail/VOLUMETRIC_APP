// The warnings in force as the Alerts page lists them.

import type { Warning } from "../../backend/types";

/** The warnings with the newest first; those that began together keep their order. */
export function newestFirst(active: readonly Warning[]): Warning[] {
  return [...active].sort((a, b) => b.since_ms - a.since_ms);
}

/** The sensor a warning belongs to, counted from 0 ("dirty:3" is 2); null when it names none. */
export function sensorOf(key: string): number | null {
  const k = /:([1-9]\d*)$/.exec(key);
  return k ? Number(k[1]) - 1 : null;
}

/** The keys in force as one text, the same in whatever order they are listed. */
export function keysText(active: readonly Warning[]): string {
  return active.map((w) => w.key).sort().join("\n");
}
