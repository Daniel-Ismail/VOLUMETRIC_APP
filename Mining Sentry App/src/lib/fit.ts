// Chart axis limits on a 1-2-5 step that change only when the data needs it, as the viewer's
// dashboard and spike monitor fit theirs.

/** The smallest of 1, 2, 5 or 10 × 10^floor(log10 v) that is at least `v` (v > 0). */
export function nice(v: number): number {
  const k = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].map((m) => m * k).find((x) => x >= v) ?? 10 * k;
}

/**
 * The limits of an axis showing data from `lo` to `hi`, starting from `current`: a limit moves
 * only when the data leaves the range or has shrunk to under a quarter of it, then to the nice
 * value above 1.15 × the data. `sym` keeps the range symmetric about zero. Returns `current`
 * itself when nothing changes. Non-finite data counts as 0.
 */
export function fitRange(current: [number, number], lo: number, hi: number, sym = false): [number, number] {
  const l = Number.isFinite(lo) ? lo : 0;
  const h = Number.isFinite(hi) ? hi : 0;
  let [b0, t0] = current;
  if (sym) {
    const m = Math.max(Math.abs(l), Math.abs(h));
    const want = m > 0 ? nice(m * 1.15) : 1;
    return (m > t0 || m < t0 / 4) && want !== t0 ? [-want, want] : current;
  }
  const wantT = h > 0 ? nice(h * 1.15) : 1;
  const wantB = l < 0 ? -nice(-l * 1.15) : 0;
  let changed = false;
  if ((h > t0 || h < t0 / 4) && wantT !== t0) {
    t0 = wantT;
    changed = true;
  }
  if ((l < b0 || (b0 < 0 && l > b0 / 4)) && wantB !== b0) {
    b0 = wantB;
    changed = true;
  }
  return changed ? [b0, t0] : current;
}

/**
 * The top of a linear axis from 0 for data up to `vmax`, starting from `top`: at least 5, on a
 * 1-2-5 step above 1.25 × the data, changed only when the data leaves the axis or falls under
 * a quarter of it.
 */
export function fitLinear(top: number, vmax: number): number {
  const want = nice(Math.max(5, vmax * 1.25));
  return (vmax > top || (top > 5 && vmax < top / 4)) && want !== top ? want : top;
}

/** The top of a log axis (from 0.8) for data up to `vmax`: a power of ten, at least 10. */
export function fitLog(_top: number, vmax: number): number {
  return 10 ** Math.max(1, Math.ceil(Math.log10(Math.max(vmax, 1)) + 0.3));
}

/** The largest finite value, 0 when there is none. */
export function finiteMax(values: Iterable<number | null>): number {
  let m = Number.NEGATIVE_INFINITY;
  for (const v of values) if (v !== null && Number.isFinite(v) && v > m) m = v;
  return m === Number.NEGATIVE_INFINITY ? 0 : m;
}
