import { Color, SRGBColorSpace } from "three";
import { colorAt } from "../../lib/palette";
import { buildSurface, buildWalls, floorExtent, meshLines, sameCover, updateColours, updateHeights, updateWalls } from "./geometry";

const NONE = Number.NaN;
const axis = new Float32Array([0, 10, 20]);
const holed = () => new Float32Array([1, 2, 3, 4, NONE, 6, 7, 8, 9]);

test("buildSurface drops triangles touching a NaN point", () => {
  const full = buildSurface(new Float32Array(9).fill(5), axis, axis);
  expect(full.index).toHaveLength(8 * 3);
  expect([...full.positions.subarray(3 * 5, 3 * 6)]).toEqual([20, 10, 5]);
  // Every triangle turns counter-clockwise seen from above, so its normal points up.
  for (let t = 0; t < full.index.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => full.positions.subarray(3 * full.index[t + k]));
    expect((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).toBeGreaterThan(0);
  }

  const { positions, index, vertexMask } = buildSurface(holed(), axis, axis);
  expect([...vertexMask]).toEqual([1, 1, 1, 1, 0, 1, 1, 1, 1]);
  expect([...index]).not.toContain(4);
  expect(index).toHaveLength(2 * 3);
  expect([...positions].every(Number.isFinite)).toBe(true);
});

test("mesh lines skip NaN neighbours and sit 1.5 mm above", () => {
  const full = meshLines(axis, axis, new Float32Array(9).fill(5));
  expect(full).toHaveLength(12 * 6);
  expect([...full.subarray(0, 6)]).toEqual([0, 0, 6.5, 10, 0, 6.5]);

  const lines = meshLines(axis, axis, holed());
  expect(lines).toHaveLength(8 * 6);
  for (let p = 0; p < lines.length; p += 3) expect([lines[p], lines[p + 1]]).not.toEqual([10, 10]);
  expect(lines[2]).toBe(2.5);

  // An array of the right length is filled again, not replaced.
  expect(meshLines(axis, axis, holed(), lines)).toBe(lines);
  expect(meshLines(axis, axis, new Float32Array(9), lines)).not.toBe(lines);
});

test("an empty surface draws nothing", () => {
  const empty = new Float32Array(9).fill(NONE);
  expect(buildSurface(empty, axis, axis).index).toHaveLength(0);
  expect(meshLines(axis, axis, empty)).toHaveLength(0);
});

test("the heights update in place while the covered points stay the same", () => {
  const { positions, vertexMask } = buildSurface(holed(), axis, axis);
  const next = holed().map((z) => z * 10);
  expect(sameCover(next, vertexMask)).toBe(true);
  updateHeights(positions, next, axis, axis);
  expect(positions[3 * 8 + 2]).toBe(90);
  expect(positions[3 * 4 + 2]).toBe(0);
  expect(sameCover(new Float32Array(9), vertexMask)).toBe(false);
  expect(sameCover(new Float32Array(6), vertexMask)).toBe(false);
});

test("the colours are the palette's over the range, in the renderer's linear space", () => {
  const colours = new Float32Array(9);
  updateColours(colours, new Float32Array([0, 400, 2000]), "CLASSIC", 0, 800);
  [0, 0.5, 1].forEach((t, i) => {
    const [r, g, b] = colorAt("CLASSIC", t).map((v) => v / 255);
    const want = new Color().setRGB(r, g, b, SRGBColorSpace).toArray();
    want.forEach((v, c) => expect(colours[3 * i + c]).toBeCloseTo(v, 1));
  });
});

test("the floor reaches past the outer footprints", () => {
  const ys = new Float32Array([-331, 0, 331]);
  expect(floorExtent([-300, 0, 300], 331, ys, 800)).toEqual({ w: 1442, l: 742, h: 800 });
});

/** The walls of a surface, each as its four corners and the normal its winding gives. */
function wallsOf(surface: Float32Array, xs: Float32Array, ys: Float32Array) {
  const { positions, index } = buildSurface(surface, xs, ys);
  const walls = buildWalls(positions, index);
  const quads = Array.from({ length: walls.edges.length / 2 }, (_, q) => {
    const [a, b, c] = [0, 1, 2].map((k) => walls.positions.subarray(3 * walls.index[6 * q + k]));
    const u = [0, 1, 2].map((k) => b[k] - a[k]);
    const v = [0, 1, 2].map((k) => c[k] - a[k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(...n);
    return {
      corners: [...walls.positions.subarray(12 * q, 12 * q + 12)],
      winding: n.map((k) => k / len + 0),
      normals: [...walls.normals.subarray(12 * q, 12 * q + 12)].map((k) => k + 0),
    };
  });
  return { walls, quads };
}

test("walls close the boundary down to the floor, facing outwards", () => {
  // 4 × 3 points: 2 · 3 + 2 · 2 quads, each with corners of its own.
  const xs = new Float32Array([0, 10, 20, 30]);
  const surface = new Float32Array(12).map((_, i) => 5 + i);
  const { walls, quads } = wallsOf(surface, xs, axis);
  expect(quads).toHaveLength(10);
  expect(walls.positions).toHaveLength(10 * 4 * 3);
  expect(walls.index).toHaveLength(10 * 6);

  const facing = { "0,-1,0": 0, "0,1,0": 0, "-1,0,0": 0, "1,0,0": 0 } as Record<string, number>;
  for (const { corners, winding, normals } of quads) {
    facing[winding.join()]++;
    for (let k = 0; k < 4; k++) expect(normals.filter((_, i) => Math.floor(i / 3) === k)).toEqual(winding);
    // The side the wall stands on is the side it faces.
    const [x, y] = [corners[0], corners[1]];
    const at = { "0,-1,0": y === 0, "0,1,0": y === 20, "-1,0,0": x === 0, "1,0,0": x === 30 } as Record<string, boolean>;
    expect(at[winding.join()]).toBe(true);
    // From the measured heights down to 0.
    expect(corners[2]).toBeGreaterThan(0);
    expect(corners[5]).toBeGreaterThan(0);
    expect([corners[8], corners[11]]).toEqual([0, 0]);
  }
  expect(facing).toEqual({ "0,-1,0": 3, "0,1,0": 3, "-1,0,0": 2, "1,0,0": 2 });
});

test("walls stand along the covered columns only", () => {
  const xs = new Float32Array([0, 10, 20, 30]);
  const row = [NONE, 5, 5, NONE];
  const { quads } = wallsOf(new Float32Array([...row, ...row, ...row]), xs, axis);
  // The covered region is 2 × 3 points.
  expect(quads).toHaveLength(2 * 1 + 2 * 2);
  expect(wallsOf(new Float32Array(9).fill(NONE), axis, axis).quads).toHaveLength(0);
});

test("walls stand around a hole inside the covered region, facing into it", () => {
  const five = new Float32Array([0, 10, 20, 30, 40]);
  const surface = new Float32Array(25).fill(5);
  surface[12] = NONE;
  const { quads } = wallsOf(surface, five, five);
  // 16 along the outside; around the missing point the 6 triangles that touch it are gone.
  const inner = quads.filter(({ corners }) =>
    [0, 1, 3, 4].every((k) => corners[k] > 0 && corners[k] < 40),
  );
  expect(quads).toHaveLength(16 + 6);
  expect(inner).toHaveLength(6);
  for (const { corners, winding, normals } of inner) {
    const middle = [(corners[0] + corners[3]) / 2, (corners[1] + corners[4]) / 2];
    // Towards the point that is missing, at 20, 20.
    expect(winding[0] * (20 - middle[0]) + winding[1] * (20 - middle[1])).toBeGreaterThan(0);
    winding.forEach((n, i) => expect(normals[i]).toBeCloseTo(n, 6));
    expect([corners[8], corners[11]]).toEqual([0, 0]);
  }
});

test("walls follow the surface in place, in the colours of its edge", () => {
  const { positions, index } = buildSurface(new Float32Array(9).fill(5), axis, axis);
  const walls = buildWalls(positions, index);
  const before = walls.positions;
  updateHeights(positions, new Float32Array(9).fill(50), axis, axis);
  const colours = new Float32Array(27).map((_, i) => i / 32);
  updateWalls(walls, positions, colours);
  expect(walls.positions).toBe(before);
  const [a, b] = walls.edges;
  expect([walls.positions[2], walls.positions[5]]).toEqual([50, 50]);
  // The top corners a, b and the bottom ones b, a carry the colours of a and b.
  [a, b, b, a].forEach((v, k) => {
    expect([...walls.colours.subarray(3 * k, 3 * k + 3)]).toEqual([...colours.subarray(3 * v, 3 * v + 3)]);
  });
});
