// The height surface as the viewer draws it: quads over the covered column runs, each in one
// colour shaded by its slope, and the wire lattice through the measured zone centres.

import type { Snapshot } from "../../backend/types";
import { colorAt, type PaletteName } from "../../lib/palette";

/** The light the quads are shaded by, normalised, as the viewer's. */
const LIGHT = (() => {
  const v = [-0.45, -0.55, 0.7];
  const len = Math.hypot(...v);
  return v.map((c) => c / len);
})();

type Point = readonly [number, number, number];
/** A quad's corners in order around it. */
export type Quad = readonly [Point, Point, Point, Point];

/**
 * The colour of one quad (corners in order, z NaN counts as 0) as sRGB 0..1: the palette at
 * the mean of its four corner heights over lo..hi, shaded by
 * clip(0.55 + 0.45·|n·L| / L_z, 0.55, 1.04) with n the normal of its diagonals, then
 * clipped to 0..1.
 */
export function quadColour(
  palette: PaletteName,
  corners: Quad,
  lo: number,
  hi: number,
): [number, number, number] {
  const z = corners.map((c) => (Number.isNaN(c[2]) ? 0 : c[2]));
  const mean = (z[0] + z[1] + z[2] + z[3]) / 4;
  const [r, g, b] = colorAt(palette, (mean - lo) / (hi - lo));
  const d1 = [corners[2][0] - corners[0][0], corners[2][1] - corners[0][1], z[2] - z[0]];
  const d2 = [corners[3][0] - corners[1][0], corners[3][1] - corners[1][1], z[3] - z[1]];
  const n = [d1[1] * d2[2] - d1[2] * d2[1], d1[2] * d2[0] - d1[0] * d2[2], d1[0] * d2[1] - d1[1] * d2[0]];
  const len = Math.hypot(n[0], n[1], n[2]) + 1e-9;
  const dot = Math.abs((n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]) / len);
  const shade = Math.min(1.04, Math.max(0.55, 0.55 + (0.45 * dot) / LIGHT[2]));
  const k = shade / 255;
  return [Math.min(1, r * k), Math.min(1, g * k), Math.min(1, b * k)];
}

/** The runs [first, end) of covered columns, two columns or more, as the viewer's `runs`. */
export function coveredRuns(surface: Float32Array, nx: number): [number, number][] {
  const runs: [number, number][] = [];
  let j = 0;
  while (j < nx) {
    if (Number.isNaN(surface[j])) {
      j++;
      continue;
    }
    let k = j;
    while (k < nx && !Number.isNaN(surface[k])) k++;
    if (k - j >= 2) runs.push([j, k]);
    j = k;
  }
  return runs;
}

/** `x` rounded to a whole number, a tie to the even one, as Python's `round()`. */
function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** The mesh rows through the zone centres (viewer `wire_rows`, `int(round(...))`). */
export function wireRows(res: number, mesh: number): number[] {
  return Array.from({ length: res }, (_, k) => roundHalfEven((k + 0.5) * mesh));
}

type WireShape = Pick<Snapshot, "nx" | "ny" | "n" | "res" | "half_mm" | "spacing_mm"> & {
  xs: Float32Array;
  /** The fused heights, row-major; a NaN column is not covered. */
  surface: Float32Array;
};

/**
 * The wire lattice as pairs of mesh indices (row · nx + column): along x on every zone-centre
 * row over each covered run, and along y over all rows on every zone-centre column that is
 * covered (viewer `wire_rows`, `wire_cols`).
 */
export function wirePairs(g: WireShape, runs: readonly [number, number][]): [number, number][] {
  const { nx, ny, n, res, half_mm: half, spacing_mm: spacing, xs, surface } = g;
  const mesh = (ny - 1) / res;
  const zone = (2 * half) / res;
  const rows = wireRows(res, mesh);
  const cols: number[] = [];
  for (let s = 0; s < n; s++) {
    const sx = (s - (n - 1) / 2) * spacing;
    for (let c = 0; c < res; c++) {
      const x = sx - half + (c + 0.5) * zone;
      let best = 0;
      for (let i = 1; i < nx; i++) if (Math.abs(xs[i] - x) < Math.abs(xs[best] - x)) best = i;
      cols.push(best);
    }
  }
  const pairs: [number, number][] = [];
  for (const [a, b] of runs) {
    for (const r of rows) for (let c = a; c < b - 1; c++) pairs.push([r * nx + c, r * nx + c + 1]);
  }
  for (const c of cols) {
    if (Number.isNaN(surface[c])) continue;
    for (let r = 0; r < ny - 1; r++) pairs.push([r * nx + c, (r + 1) * nx + c]);
  }
  return pairs;
}
