// Axis ticks on round numbers, as the viewer's tick locator places them.

/** Steps between ticks: 1, 2, 2.5, 5 or 10 × 10^k. */
const STEPS = [1, 2, 2.5, 5, 10];

/** At most about `bins` + 1 round values from `lo` to `hi`, both included when round. */
export function niceTicks(lo: number, hi: number, bins: number): number[] {
  const span = hi - lo;
  if (!(span > 0) || !Number.isFinite(span)) return [];
  const raw = span / bins;
  const k = 10 ** Math.floor(Math.log10(raw));
  const step = (STEPS.find((m) => m * k >= raw * 0.9999) ?? 10) * k;
  const out: number[] = [];
  for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9; i++) {
    out.push(Number((i * step).toPrecision(12)));
  }
  return out;
}
