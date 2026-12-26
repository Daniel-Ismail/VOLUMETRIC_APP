// The map of one sensor's zones, for its card and for the sheet of all sensors.

import type { Snapshot } from "../../backend/types";
import { resolvePalette } from "../../lib/palette";
import type { Unit } from "../../lib/units";
import { useApp } from "../../state/store";
import { ZoneMap } from "./ZoneMap";

/** The heights of the zones, or with `raw` their distances as the RAW / AVG setting asks. */
export function SensorZones({ snap, k, raw, size }: { snap: Snapshot; k: number; raw: boolean; size: number }) {
  const setting = useApp((s) => s.snapshot?.palette ?? "AUTO");
  const theme = useApp((s) => s.resolvedTheme);
  const range = useApp((s) => s.range);
  const view = useApp((s) => s.settings?.raw_view ?? "raw");
  if (snap.sensors[k].age_s === null) {
    return (
      <p
        style={{ width: size, height: size }}
        className="flex shrink-0 items-center justify-center rounded-sm bg-line-soft text-xs text-muted"
      >
        no data
      </p>
    );
  }
  const rr = snap.res * snap.res;
  function own<T extends Float32Array | Uint8Array>(name: string): T | undefined {
    return snap.arrays[name]?.subarray(k * rr, (k + 1) * rr) as T | undefined;
  }
  return (
    <ZoneMap
      label={`S${k + 1} ${raw ? "distances" : "zones"}`}
      values={own<Float32Array>(raw ? view : "zone_h") ?? new Float32Array(rr).fill(Number.NaN)}
      res={snap.res}
      lo={raw ? 0 : range[0]}
      hi={raw ? snap.h_mm : range[1]}
      palette={resolvePalette(setting, theme === "dark")}
      removed={own<Uint8Array>("removed")}
      blocked={own<Uint8Array>("blocked")}
      unit={snap.unit as Unit}
      raw={raw}
      size={size}
    />
  );
}
