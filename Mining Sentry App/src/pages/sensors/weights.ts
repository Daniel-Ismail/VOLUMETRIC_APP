// How much each sensor counts across the belt: its distance to its own edge as a share of these
// distances of every sensor that sees the spot, as the engine weighs the readings.

/** Points along a sensor's ground that its curve is drawn through. */
const POINTS = 64;
/** A spot this close outside an edge (mm) still lies on it. */
const ON_EDGE_MM = 1e-6;

/** The places of the `n` sensors across the belt (mm), S1 first. */
export function sensorCentres(n: number, spacing: number): number[] {
  return Array.from({ length: n }, (_, s) => (s - (n - 1) / 2) * spacing);
}

/**
 * The weight of each sensor at `x` (mm); they sum to 1 where a sensor looks, else all are 0. One
 * set aside does not look.
 */
export function weightsAt(
  x: number, centres: readonly number[], half: number, aside: readonly boolean[] = [],
): number[] {
  const edge = centres.map((c, s) => (aside[s] ? -Infinity : half - Math.abs(x - c)));
  const sum = edge.reduce((a, d) => a + Math.max(d, 0), 0);
  if (sum > ON_EDGE_MM) return edge.map((d) => Math.max(d, 0) / sum);
  // Only edges here: they share.
  const on = edge.map((d) => (d >= -ON_EDGE_MM ? 1 : 0) as number);
  const seen = on.reduce((a, b) => a + b, 0);
  return on.map((v) => (seen ? v / seen : 0));
}

/**
 * The curve of sensor `s` over its own ground: `x` (mm) and its weight there, left to right. One
 * set aside has the curve it would have with every sensor in use.
 */
export function tentPoints(
  s: number, centres: readonly number[], half: number, aside: readonly boolean[] = [],
): [x: number, weight: number][] {
  const out = aside[s] ? [] : aside;
  const x0 = centres[s] - half;
  const x1 = centres[s] + half;
  // With the places where another sensor's ground begins or ends the corners are exact.
  const corners = centres.flatMap((c) => [c - half, c, c + half]).filter((x) => x > x0 && x < x1);
  const even = Array.from({ length: POINTS + 1 }, (_, i) => (i === POINTS ? x1 : x0 + ((x1 - x0) * i) / POINTS));
  const xs = [...new Set([...even, ...corners])].sort((a, b) => a - b);
  return xs.map((x) => [x, weightsAt(x, centres, half, out)[s]]);
}
