// The height surface of the 3D view: lit, coloured by height, with its mesh lines; updated in
// place from each snapshot.

import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { PaletteName } from "../../lib/palette";
import { TOKENS } from "../../lib/theme";
import type { ResolvedTheme } from "../../state/store";
import { buildSurface, buildWalls, meshLines, sameCover, updateColours, updateHeights, updateWalls, type Walls } from "./geometry";

/** Where the light comes from: the front left above, so a box's right side lies in shade. */
const LIGHT_FROM = new THREE.Vector3(-0.6, -1, 1.2).normalize();
/** The sky's and the sun's shares of the light. */
const SKY_SHARE = 0.9;
const SUN_SHARE = 1.1;
/**
 * The renderer divides diffuse light by π; with this factor a level surface shows its palette
 * colour exactly as the legend does, and slopes are darker or lighter than it.
 */
const LIGHT_SCALE = Math.PI / (SKY_SHARE + SUN_SHARE * LIGHT_FROM.z);
const SKY_INTENSITY = SKY_SHARE * LIGHT_SCALE;
const SUN_INTENSITY = SUN_SHARE * LIGHT_SCALE;
const SKY_COLOUR = "white";
/** A dull surface, as bulk material is. */
const ROUGHNESS = 0.85;
/** How strong the mesh lines are: white on the dark theme, ink on the light one. */
const MESH_OPACITY: Record<ResolvedTheme, number> = { dark: 0.11, light: 0.17 };

/** The heights (mm, NaN where nothing is covered) row by row, and the places of the columns and the rows. */
export interface SurfaceArrays {
  surface: Float32Array;
  xs: Float32Array;
  ys: Float32Array;
}

interface Props extends SurfaceArrays {
  palette: PaletteName;
  lo: number;
  hi: number;
  mesh: boolean;
  theme: ResolvedTheme;
}

/** The walls' geometry over their own arrays; the normals never change. */
function wallGeometryOf(walls: Walls): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(walls.positions, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute("color", new THREE.BufferAttribute(walls.colours, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute("normal", new THREE.BufferAttribute(walls.normals, 3));
  g.setIndex(new THREE.BufferAttribute(walls.index, 1));
  return g;
}

/** What is built once per shape of the covered region and then updated in place. */
interface Built {
  nx: number;
  mask: Uint8Array;
  geometry: THREE.BufferGeometry;
  walls: Walls;
  wallGeometry: THREE.BufferGeometry;
}

/** A geometry with the attributes `position` and, for the surface, `color`. */
function geometryOf(positions: Float32Array, index?: Uint32Array): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  if (index) {
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(positions.length), 3).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(index, 1));
  }
  return g;
}

export function Surface({ surface, xs, ys, palette, lo, hi, mesh, theme }: Props) {
  const invalidate = useThree((s) => s.invalidate);

  // The triangles hold as long as the shape and the covered points stay; then only the heights
  // and the colours change.
  const held = useRef<Built | null>(null);
  if (!held.current || held.current.nx !== xs.length || !sameCover(surface, held.current.mask)) {
    const { positions, index, vertexMask } = buildSurface(surface, xs, ys);
    const walls = buildWalls(positions, index);
    held.current = {
      nx: xs.length,
      mask: vertexMask,
      geometry: geometryOf(positions, index),
      walls,
      wallGeometry: wallGeometryOf(walls),
    };
  }
  const { geometry, walls, wallGeometry } = held.current;
  useEffect(
    () => () => {
      geometry.dispose();
      wallGeometry.dispose();
    },
    [geometry, wallGeometry],
  );

  useLayoutEffect(() => {
    const { position, color } = geometry.attributes;
    updateHeights(position.array as Float32Array, surface, xs, ys);
    position.needsUpdate = true;
    updateColours(color.array as Float32Array, surface, palette, lo, hi);
    color.needsUpdate = true;
    geometry.computeVertexNormals();
    updateWalls(walls, position.array as Float32Array, color.array as Float32Array);
    wallGeometry.attributes.position.needsUpdate = true;
    wallGeometry.attributes.color.needsUpdate = true;
    invalidate();
  }, [geometry, walls, wallGeometry, surface, xs, ys, palette, lo, hi, invalidate]);

  // The mesh lines have one length per covered shape, so they are filled in place too.
  const lines = useMemo(() => geometryOf(meshLines(xs, ys, surface)), [geometry]);
  useEffect(() => () => lines.dispose(), [lines]);
  useLayoutEffect(() => {
    if (!mesh) return;
    const { position } = lines.attributes;
    meshLines(xs, ys, surface, position.array as Float32Array);
    position.needsUpdate = true;
    invalidate();
  }, [lines, mesh, surface, xs, ys, invalidate]);

  // Nothing covered, nothing drawn.
  const drawn = geometry.index!.count > 0;
  return (
    <group>
      <hemisphereLight args={[SKY_COLOUR, TOKENS[theme].chrome, SKY_INTENSITY]} />
      <directionalLight position={LIGHT_FROM} intensity={SUN_INTENSITY} />
      {/* The surface is always in view, so its bounds are never worked out. */}
      {drawn && [geometry, wallGeometry].map((g) => (
        <mesh key={g.uuid} geometry={g} frustumCulled={false}>
          {/* Pushed back in depth so that the mesh lines stay whole on steep sides too. */}
          <meshStandardMaterial
            vertexColors
            roughness={ROUGHNESS}
            metalness={0}
            side={THREE.DoubleSide}
            polygonOffset
            polygonOffsetFactor={1}
            polygonOffsetUnits={1}
          />
        </mesh>
      ))}
      {drawn && mesh && (
        <lineSegments geometry={lines} frustumCulled={false}>
          <lineBasicMaterial
            color={theme === "dark" ? SKY_COLOUR : TOKENS.light.ink}
            transparent
            opacity={MESH_OPACITY[theme]}
            depthWrite={false}
          />
        </lineSegments>
      )}
    </group>
  );
}
