// The surface of the 3D view as arrays for the renderer: one vertex per mesh point, the
// triangles and the mesh lines between covered points, the colours, and the floor's size.

import { Color, SRGBColorSpace } from "three";
import { colorAt, type PaletteName } from "../../lib/palette";

/** How far the mesh lines sit above the surface (mm), so that the surface does not hide them. */
const MESH_LIFT_MM = 1.5;
/** How far the floor reaches past the outer footprints across the belt and along it (mm). */
const FLOOR_MARGIN_ACROSS_MM = 90;
const FLOOR_MARGIN_ALONG_MM = 40;

/** The rails along both sides of the floor are so wide (mm). */
export const RAIL_WIDTH_MM = 20;

/** A point of the scene (mm). */
export type Point = [x: number, y: number, z: number];

/** The size of the scene (mm): the floor across and along the belt, and the belt height. */
export interface Extent {
  w: number;
  l: number;
  h: number;
}

/** The floor under sensors at `sx` with footprints of ±`half_mm`, and the belt height above it. */
export function floorExtent(sx: number[], half_mm: number, ys: Float32Array, h_mm: number): Extent {
  return {
    w: Math.max(...sx) - Math.min(...sx) + 2 * (half_mm + FLOOR_MARGIN_ACROSS_MM),
    l: ys[ys.length - 1] - ys[0] + 2 * FLOOR_MARGIN_ALONG_MM,
    h: h_mm,
  };
}

/** Half a sensor body's side: a share of half the footprint, but at least so much (mm). */
const BODY_SHARE = 0.08;
const BODY_LEAST_MM = 25;
/** A body's height as a share of its side. */
const BODY_HEIGHT = 0.3;

/** The size of a sensor's body over a footprint of ±`half` (mm). */
export function bodySize(half: number): { side: number; height: number } {
  const side = 2 * Math.max(BODY_LEAST_MM, BODY_SHARE * half);
  return { side, height: BODY_HEIGHT * side };
}

/** Writes every mesh point into `positions`; a point that is not covered lies on the floor. */
export function updateHeights(positions: Float32Array, surface: Float32Array, xs: Float32Array, ys: Float32Array): void {
  const nx = xs.length;
  for (let r = 0, i = 0; r < ys.length; r++) {
    for (let c = 0; c < nx; c++, i++) {
      positions[3 * i] = xs[c];
      positions[3 * i + 1] = ys[r];
      positions[3 * i + 2] = Number.isFinite(surface[i]) ? surface[i] : 0;
    }
  }
}

/**
 * The surface (row-major, `ys` rows of `xs` points) as indexed triangles facing up. The mask
 * is 1 on covered points; a triangle with a NaN corner is left out.
 */
export function buildSurface(
  surface: Float32Array,
  xs: Float32Array,
  ys: Float32Array,
): { positions: Float32Array; index: Uint32Array; vertexMask: Uint8Array } {
  const nx = xs.length;
  const ny = ys.length;
  const positions = new Float32Array(3 * nx * ny);
  updateHeights(positions, surface, xs, ys);
  const vertexMask = new Uint8Array(nx * ny);
  for (let i = 0; i < vertexMask.length; i++) vertexMask[i] = Number.isFinite(surface[i]) ? 1 : 0;

  const index: number[] = [];
  for (let r = 0; r < ny - 1; r++) {
    for (let c = 0; c < nx - 1; c++) {
      const a = r * nx + c;
      const b = a + 1;
      const d = a + nx;
      const e = d + 1;
      if (vertexMask[a] && vertexMask[b] && vertexMask[e]) index.push(a, b, e);
      if (vertexMask[a] && vertexMask[e] && vertexMask[d]) index.push(a, e, d);
    }
  }
  return { positions, index: Uint32Array.from(index), vertexMask };
}

/** The walls under the edge of the surface: four corners per wall, which share nothing. */
export interface Walls {
  /** Per wall the surface points at its top left and top right, seen from outside. */
  edges: Uint32Array;
  positions: Float32Array;
  normals: Float32Array;
  colours: Float32Array;
  index: Uint32Array;
}

/**
 * Upright walls from the boundary of the surface down to the floor, facing outwards, so that a
 * load cut off by the end of the measured area is drawn as the solid whose volume is counted.
 * `positions` and `index` are the surface's own; `updateWalls` fills in the colours.
 */
export function buildWalls(positions: Float32Array, index: Uint32Array): Walls {
  // A side of a triangle is on the boundary when no other triangle runs along it the other way.
  const points = positions.length / 3;
  const sides = new Set<number>();
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) sides.add(index[t + k] * points + index[t + ((k + 1) % 3)]);
  }
  const edges: number[] = [];
  for (const side of sides) {
    const a = Math.floor(side / points);
    const b = side % points;
    if (!sides.has(b * points + a)) edges.push(a, b);
  }

  const count = edges.length / 2;
  const walls: Walls = {
    edges: Uint32Array.from(edges),
    positions: new Float32Array(12 * count),
    normals: new Float32Array(12 * count),
    colours: new Float32Array(12 * count),
    index: new Uint32Array(6 * count),
  };
  for (let q = 0; q < count; q++) {
    // The triangles turn counter-clockwise, so the outside lies to the right of the side.
    const [a, b] = [3 * edges[2 * q], 3 * edges[2 * q + 1]];
    const dx = positions[b] - positions[a];
    const dy = positions[b + 1] - positions[a + 1];
    const length = Math.hypot(dx, dy);
    for (let k = 0; k < 4; k++) walls.normals.set([dy / length, -dx / length, 0], 12 * q + 3 * k);
    walls.index.set([3, 2, 1, 3, 1, 0].map((k) => 4 * q + k), 6 * q);
  }
  updateWalls(walls, positions);
  return walls;
}

/** Moves the walls to the surface's `positions`, and gives them its `colours` from top to floor. */
export function updateWalls(walls: Walls, positions: Float32Array, colours?: Float32Array): void {
  const { edges } = walls;
  for (let q = 0; q < edges.length / 2; q++) {
    // The corners: top left, top right, bottom right, bottom left.
    for (let k = 0; k < 4; k++) {
      const from = 3 * edges[2 * q + (k === 1 || k === 2 ? 1 : 0)];
      const to = 12 * q + 3 * k;
      walls.positions[to] = positions[from];
      walls.positions[to + 1] = positions[from + 1];
      walls.positions[to + 2] = k < 2 ? positions[from + 2] : 0;
      if (!colours) continue;
      walls.colours[to] = colours[from];
      walls.colours[to + 1] = colours[from + 1];
      walls.colours[to + 2] = colours[from + 2];
    }
  }
}

/** Whether `surface` covers exactly the points of `vertexMask`, so that its triangles still hold. */
export function sameCover(surface: Float32Array, vertexMask: Uint8Array): boolean {
  if (surface.length !== vertexMask.length) return false;
  for (let i = 0; i < vertexMask.length; i++) {
    if (Number.isFinite(surface[i]) !== (vertexMask[i] === 1)) return false;
  }
  return true;
}

/** The steps a palette is drawn in, as in the top view. */
const LUT_STEPS = 256;
const luts = new Map<PaletteName, Float32Array>();

/** The palette in `LUT_STEPS` steps, in the renderer's linear colour space. */
function linearLut(palette: PaletteName): Float32Array {
  let lut = luts.get(palette);
  if (!lut) {
    lut = new Float32Array(3 * LUT_STEPS);
    const colour = new Color();
    for (let i = 0; i < LUT_STEPS; i++) {
      const [r, g, b] = colorAt(palette, i / (LUT_STEPS - 1));
      colour.setRGB(r / 255, g / 255, b / 255, SRGBColorSpace).toArray(lut, 3 * i);
    }
    luts.set(palette, lut);
  }
  return lut;
}

/** Writes the colour of every mesh point: `palette` over the heights `lo`..`hi` (mm). */
export function updateColours(
  colours: Float32Array,
  surface: Float32Array,
  palette: PaletteName,
  lo: number,
  hi: number,
): void {
  const lut = linearLut(palette);
  const k = (LUT_STEPS - 1) / Math.max(hi - lo, 1e-9);
  for (let i = 0; i < surface.length; i++) {
    const t = Number.isFinite(surface[i]) ? (surface[i] - lo) * k : 0;
    const at = 3 * Math.round(Math.min(LUT_STEPS - 1, Math.max(0, t)));
    colours[3 * i] = lut[at];
    colours[3 * i + 1] = lut[at + 1];
    colours[3 * i + 2] = lut[at + 2];
  }
}

/**
 * The mesh as line segments (two points each) along the rows and the columns between covered
 * neighbours, just above the surface. `into` is filled and returned when it has the right length.
 */
export function meshLines(xs: Float32Array, ys: Float32Array, surface: Float32Array, into?: Float32Array): Float32Array {
  const nx = xs.length;
  const ny = ys.length;
  const covered = (i: number) => Number.isFinite(surface[i]);
  let count = 0;
  for (let r = 0, i = 0; r < ny; r++) {
    for (let c = 0; c < nx; c++, i++) {
      if (!covered(i)) continue;
      if (c + 1 < nx && covered(i + 1)) count++;
      if (r + 1 < ny && covered(i + nx)) count++;
    }
  }
  const out = into?.length === 6 * count ? into : new Float32Array(6 * count);
  let k = 0;
  function put(r: number, c: number) {
    out[k++] = xs[c];
    out[k++] = ys[r];
    out[k++] = surface[r * nx + c] + MESH_LIFT_MM;
  }
  for (let r = 0, i = 0; r < ny; r++) {
    for (let c = 0; c < nx; c++, i++) {
      if (!covered(i)) continue;
      if (c + 1 < nx && covered(i + 1)) {
        put(r, c);
        put(r, c + 1);
      }
      if (r + 1 < ny && covered(i + nx)) {
        put(r, c);
        put(r + 1, c);
      }
    }
  }
  return out;
}
