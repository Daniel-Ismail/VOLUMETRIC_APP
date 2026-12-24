// The belt under the surface: a flat slab with a grid, each sensor's mark at the front edge and,
// with the coverage shown, its footprint.

import { useMemo } from "react";
import { Line } from "@react-three/drei";
import { TOKENS } from "../../lib/theme";
import type { ResolvedTheme } from "../../state/store";
import { floorExtent } from "./geometry";
import { Label, LABEL_ORDER } from "./Label";
import { axisTicks } from "./ticks";

/**
 * The slab: how thick it is, and how far its face lies under height 0 (mm). The surface is drawn
 * pushed back in depth by about a pixel, some 4 mm in the default view; the drop is well over that.
 */
const SLAB_THICKNESS_MM = 12;
const SLAB_DROP_MM = 10;
/** The grid lies just above the slab's face, under the surface (mm). */
const GRID_Z_MM = -8;
const GRID_STEP_MM = 100;
const EDGE_WIDTH = 1.4;

/** The footprints stand this far above the belt (mm), clear of the noise of an empty one. */
const FOOTPRINT_Z_MM = 12;
const FOOTPRINT_WIDTH = 1.4;
const DASH_MM = 24;
const GAP_MM = 16;

/** The sensor marks: from the front edge of the covered belt (mm), sizes in label px. */
const MARK_INSET_MM = 40;
const MARK_PX = 10;
const MARK_TEXT_PX = 13;
/** Between the middle of a mark and its square's right, and its text's left side (px). */
const MARK_GAP_PX = 2;

interface Props {
  half_mm: number;
  /** Each sensor's place across the belt (mm). */
  sx: number[];
  ys: Float32Array;
  theme: ResolvedTheme;
  coverage: boolean;
  sensorColours: string[];
  /** The size of one label px in the scene (mm). */
  mmPerPx: number;
}

type Point = [number, number, number];

export function Floor({ half_mm: half, sx, ys, theme, coverage, sensorColours, mmPerPx: k }: Props) {
  const { chrome, line, "line-soft": lineSoft } = TOKENS[theme];
  const { w, l } = floorExtent(sx, half, ys, 0);
  const y0 = ys[0];
  const y1 = ys[ys.length - 1];

  const { edge, grid } = useMemo(() => {
    const [X, Y] = [w / 2, l / 2];
    const edge: Point[] = [[-X, -Y, GRID_Z_MM], [X, -Y, GRID_Z_MM], [X, Y, GRID_Z_MM], [-X, Y, GRID_Z_MM], [-X, -Y, GRID_Z_MM]];
    const grid = new Float32Array([
      ...axisTicks(-X, X, GRID_STEP_MM).flatMap((x) => [x, -Y, GRID_Z_MM, x, Y, GRID_Z_MM]),
      ...axisTicks(-Y, Y, GRID_STEP_MM).flatMap((y) => [-X, y, GRID_Z_MM, X, y, GRID_Z_MM]),
    ]);
    return { edge, grid };
  }, [w, l]);

  const footprints = useMemo(
    () =>
      sx.map((x): Point[] => [
        [x - half, y0, FOOTPRINT_Z_MM],
        [x + half, y0, FOOTPRINT_Z_MM],
        [x + half, y1, FOOTPRINT_Z_MM],
        [x - half, y1, FOOTPRINT_Z_MM],
        [x - half, y0, FOOTPRINT_Z_MM],
      ]),
    [sx, half, y0, y1],
  );

  return (
    <group>
      <mesh position={[0, 0, -SLAB_DROP_MM - SLAB_THICKNESS_MM / 2]}>
        <boxGeometry args={[w, l, SLAB_THICKNESS_MM]} />
        <meshBasicMaterial color={chrome} />
      </mesh>
      <lineSegments>
        <bufferGeometry key={`${w} ${l}`}>
          <bufferAttribute attach="attributes-position" args={[grid, 3]} />
        </bufferGeometry>
        <lineBasicMaterial color={lineSoft} />
      </lineSegments>
      <Line points={edge} color={line} lineWidth={EDGE_WIDTH} />
      {coverage &&
        footprints.map((points, s) => (
          <Line key={s} points={points} color={sensorColours[s]} lineWidth={FOOTPRINT_WIDTH} dashed dashSize={DASH_MM} gapSize={GAP_MM} />
        ))}
      {sx.map((x, s) => {
        const at: Point = [x, y0 + MARK_INSET_MM, 0];
        return (
          <group key={s}>
            <sprite position={at} scale={[MARK_PX * k, MARK_PX * k, 1]} center={[1 + MARK_GAP_PX / MARK_PX, 0.5]} renderOrder={LABEL_ORDER}>
              <spriteMaterial color={sensorColours[s]} depthTest={false} depthWrite={false} />
            </sprite>
            <Label text={`S${s + 1}`} at={at} px={MARK_TEXT_PX} bold colour={sensorColours[s]} halo={chrome} mmPerPx={k} anchor={[-0.1, 0.5]} />
          </group>
        );
      })}
    </group>
  );
}
