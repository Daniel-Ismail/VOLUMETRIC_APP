import { colorAt } from "../../lib/palette";
import { coveredRuns, quadColour, wirePairs, wireRows, type Quad } from "./quads";

const corners = (zs: number[]): Quad => [
  [0, 0, zs[0]],
  [1, 0, zs[1]],
  [1, 1, zs[2]],
  [0, 1, zs[3]],
];

test("a flat quad takes the palette colour at its mean height, unshaded", () => {
  const [r, g, b] = colorAt("THERMAL", 0.25);
  const c = quadColour("THERMAL", corners([200, 200, 200, 200]), 0, 800);
  expect(c[0]).toBeCloseTo(r / 255, 9);
  expect(c[1]).toBeCloseTo(g / 255, 9);
  expect(c[2]).toBeCloseTo(b / 255, 9);
});

test("a tilted quad is coloured by the mean of its corners and shaded by its normal", () => {
  // z = 1 − x: the normal is (1, 0, 1)/√2; against the light (−0.45, −0.55, 0.70)
  // 0.55 + 0.45 · |n·L| / L_z = 0.66364.
  const [r, g, b] = colorAt("CLASSIC", 0.5);
  const c = quadColour("CLASSIC", corners([1, 0, 0, 1]), 0, 1);
  expect(c[0]).toBeCloseTo((r / 255) * 0.66364, 4);
  expect(c[1]).toBeCloseTo((g / 255) * 0.66364, 4);
  expect(c[2]).toBeCloseTo((b / 255) * 0.66364, 4);
});

test("shading is clipped to 0..1 and a missing corner counts as the belt", () => {
  // z = x: the face turned to the light is shaded 1.04, capped; the last palette colour
  // reaches 1.0 in red and stays there.
  const c = quadColour("THERMAL", corners([0, 1, 1, 0]), 0, 0.5);
  expect(Math.max(...c)).toBeLessThanOrEqual(1);
  expect(c[0]).toBe(1);
  const missing = quadColour("THERMAL", corners([Number.NaN, 0, 0, 0]), 0, 800);
  const [r] = colorAt("THERMAL", 0);
  expect(missing[0]).toBeCloseTo(r / 255, 9);
});

test("coveredRuns finds the covered column runs of two or more", () => {
  const nx = 8;
  const surface = new Float32Array(nx * 2).fill(Number.NaN);
  for (const c of [1, 2, 3, 5, 6]) surface[c] = surface[nx + c] = 10;
  surface[0] = surface[nx] = Number.NaN;
  expect(coveredRuns(surface, nx)).toEqual([
    [1, 4],
    [5, 7],
  ]);
});

test("wirePairs runs through the zone centres: rows along x per run, covered columns along y", () => {
  // 1 sensor, res 2, mesh 2: ny 5, zone centres on rows 1 and 3 (round(0.5·2), round(1.5·2)).
  const xs = new Float32Array([-2, -1, 0, 1, 2]);
  const surface = new Float32Array(25).fill(5);
  const pairs = wirePairs({ nx: 5, ny: 5, n: 1, res: 2, half_mm: 2, spacing_mm: 0, xs, surface }, [[0, 5]]);
  const rowPairs = pairs.filter(([a, b]) => Math.floor(a / 5) === Math.floor(b / 5));
  expect(rowPairs).toEqual([
    [5, 6], [6, 7], [7, 8], [8, 9],
    [15, 16], [16, 17], [17, 18], [18, 19],
  ]);
  // Columns at the zone centres x = −1 and 1: indices 1 and 3, along all 5 rows.
  const colPairs = pairs.filter(([a, b]) => b - a === 5);
  expect(colPairs).toEqual([
    [1, 6], [6, 11], [11, 16], [16, 21],
    [3, 8], [8, 13], [13, 18], [18, 23],
  ]);
});

test("wireRows rounds the zone-centre rows half to even, as the viewer's round()", () => {
  // Python: [int(round((k + 0.5) * mesh)) for k in range(8)].
  expect(wireRows(8, 3)).toEqual([2, 4, 8, 10, 14, 16, 20, 22]);
  expect(wireRows(8, 4)).toEqual([2, 6, 10, 14, 18, 22, 26, 30]);
  expect(wireRows(8, 5)).toEqual([2, 8, 12, 18, 22, 28, 32, 38]);
  expect(wireRows(4, 3)).toEqual([2, 4, 8, 10]);
});
