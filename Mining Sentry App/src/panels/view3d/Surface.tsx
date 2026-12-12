// The height surface of the 3D view and its wire lattice, updated in place from each snapshot.

import { useEffect, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { Snapshot } from "../../backend/types";
import type { PaletteName } from "../../lib/palette";
import { coveredRuns, quadColour, wirePairs, type Quad } from "./surface";

/** The wire lattice: the viewer's dark blue at 17 %, lifted 0.2 % of the belt height. */
const WIRE_COLOUR = new THREE.Color().setRGB(0.04, 0.12, 0.2, THREE.SRGBColorSpace);
const WIRE_LIFT = 0.002;

interface Props {
  snap: Snapshot;
  palette: PaletteName;
  lo: number;
  hi: number;
  mesh: boolean;
}

/**
 * Quads over the covered column runs, four vertices of their own each so that every quad
 * keeps one colour; the wire lattice through the zone centres when `mesh` is on.
 */
export function Surface({ snap, palette, lo, hi, mesh }: Props) {
  const { nx, ny, n, res, half_mm: half, spacing_mm: spacing, h_mm: h } = snap;
  const { surface, xs, ys } = snap.arrays as Record<string, Float32Array>;
  const invalidate = useThree((s) => s.invalidate);
  const runs = coveredRuns(surface, nx);
  const runsKey = runs.flat().join(",");

  // A new shape gets a new geometry with its own corner list: nothing of the old one stays.
  const quads = useMemo(() => {
    const corners: number[] = [];
    for (const [a, b] of runs) {
      for (let r = 0; r < ny - 1; r++) {
        for (let c = a; c < b - 1; c++) {
          const i = r * nx + c;
          corners.push(i, i + 1, i + nx + 1, i + nx);
        }
      }
    }
    const count = corners.length / 4;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 12), 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(count * 12), 3));
    const index = new Uint32Array(count * 6);
    for (let q = 0; q < count; q++) index.set([0, 1, 2, 0, 2, 3].map((k) => 4 * q + k), 6 * q);
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    return { geometry, corners: Uint32Array.from(corners) };
    // runsKey stands for runs.
  }, [nx, ny, runsKey]);
  useEffect(() => () => quads.geometry.dispose(), [quads]);

  const wire = useMemo(() => {
    const pairs = wirePairs({ nx, ny, n, res, half_mm: half, spacing_mm: spacing, xs, surface }, runs);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pairs.length * 6), 3));
    return { geometry, ends: Uint32Array.from(pairs.flat()) };
    // The lattice follows the shape of the picture, not its heights.
  }, [nx, ny, n, res, half, spacing, runsKey]);
  useEffect(() => () => wire.geometry.dispose(), [wire]);

  useEffect(() => {
    if (!surface || surface.length < nx * ny) return;
    const height = (i: number) => (Number.isNaN(surface[i]) ? 0 : surface[i]);
    const point = (i: number): [number, number, number] => [xs[i % nx], ys[Math.floor(i / nx)], height(i)];

    const { geometry, corners } = quads;
    const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
    const col = geometry.getAttribute("color") as THREE.BufferAttribute;
    const p = pos.array as Float32Array;
    const out = col.array as Float32Array;
    const tint = new THREE.Color();
    for (let q = 0; q < corners.length / 4; q++) {
      const at = 4 * q;
      const quad: Quad = [point(corners[at]), point(corners[at + 1]), point(corners[at + 2]), point(corners[at + 3])];
      const [r, g, b] = quadColour(palette, quad, lo, hi);
      tint.setRGB(r, g, b, THREE.SRGBColorSpace);
      for (let k = 0; k < 4; k++) {
        p.set(quad[k], 12 * q + 3 * k);
        out.set([tint.r, tint.g, tint.b], 12 * q + 3 * k);
      }
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    geometry.computeBoundingSphere();

    const wp = wire.geometry.getAttribute("position") as THREE.BufferAttribute;
    const w = wp.array as Float32Array;
    const lift = WIRE_LIFT * h;
    wire.ends.forEach((i, k) => {
      const [x, y, z] = point(i);
      w.set([x, y, z + lift], 3 * k);
    });
    wp.needsUpdate = true;
    wire.geometry.computeBoundingSphere();
    invalidate();
  }, [snap, palette, lo, hi, quads, wire, surface, xs, ys, nx, ny, h, invalidate]);

  return (
    <group>
      <mesh geometry={quads.geometry}>
        <meshBasicMaterial vertexColors side={THREE.DoubleSide} />
      </mesh>
      {mesh && (
        <lineSegments geometry={wire.geometry}>
          <lineBasicMaterial color={WIRE_COLOUR} transparent opacity={0.17} depthWrite={false} />
        </lineSegments>
      )}
    </group>
  );
}
