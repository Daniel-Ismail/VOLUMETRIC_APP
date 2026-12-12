// The applied colour range: worked out once per snapshot, whichever panels are open, and kept
// in the store, where every height colour (3D surface, top view, colour bar, profile, PEAK)
// reads it.

import type { Snapshot } from "../backend/types";
import { AutoRange } from "../lib/palette";
import type { Unit } from "../lib/units";
import { useApp } from "./store";

/**
 * Follows every new snapshot and writes the applied range with `setRange` when it changes:
 * FROM is the stored bottom; the top is AUTO's while AUTO is on, else the typed top or the
 * belt height; the top always lies at least 1 mm above FROM. `clock` gives the time in
 * seconds. Returns the function that stops following.
 */
export function followAppliedRange(clock: () => number = () => performance.now() / 1000): () => void {
  const auto = new AutoRange();
  let last: Snapshot | null = null;

  function apply(snap: Snapshot) {
    const app = useApp.getState();
    const { lo_mm: lo, hi_mm, auto: on } = snap.range;
    // AUTO starts afresh from the top in force when it is switched on, and from nothing
    // when the picture changes shape or height.
    if (last && (last.res !== snap.res || last.h_mm !== snap.h_mm)) auto.reset();
    else if (on && !last?.range.auto) auto.reset(app.range[1]);
    last = snap;

    const unit = (app.settings?.units ?? snap.unit) as Unit;
    const top = on ? auto.update(snap.kpis.peak_mm, clock(), lo, unit) : (hi_mm ?? snap.h_mm);
    const hi = Math.max(top, lo + 1);
    const [curLo, curHi] = app.range;
    if (lo !== curLo || hi !== curHi) app.setRange(lo, hi);
  }

  const current = useApp.getState().snapshot;
  if (current) apply(current);
  return useApp.subscribe((state, prev) => {
    if (state.snapshot && state.snapshot !== prev.snapshot) apply(state.snapshot);
  });
}
