// The rows of the fusion table: what each sensor and each pair measures alone, and the fused
// surface.

import type { Snapshot } from "../../backend/types";
import { fmtFixed } from "../../lib/format";
import { ulen, type Unit } from "../../lib/units";

export interface FusionRow {
  name: string;
  volume: string;
  /** Empty for a pair, as is the share. */
  peak: string;
  share: string;
}

/** A sensor's share of the fused surface as "38 %"; one set aside has none. */
export function shareText(share: number, aside: boolean): string {
  return aside ? "—" : `${fmtFixed(share, 0)} %`;
}

/** The singles and the pairs in the engine's order, then the fused surface in place of the larger groups. */
export function fusionRows(snap: Snapshot): FusionRow[] {
  const unit = snap.unit as Unit;
  const rows: FusionRow[] = [];
  for (const [name, , volume] of snap.kpis.volume_row) {
    const members = name.split("+");
    if (members.length > 2) continue;
    const s = members.length === 1 ? Number(name.substring(1)) - 1 : -1;
    const sensor = snap.sensors[s];
    rows.push({
      name,
      volume,
      peak: sensor ? ulen(sensor.peak_mm, unit) : "",
      share: sensor ? shareText(sensor.share_pct, snap.aside[s]) : "",
    });
  }
  rows.push({ name: "Fused", volume: snap.kpis.texts.volume, peak: ulen(snap.kpis.peak_mm, unit), share: "100 %" });
  return rows;
}
