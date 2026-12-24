// The axes of the 3D scene: across the belt along the front edge, the belt's travel on the
// right with an arrowhead, and the height at the front left corner up to the belt height.

import { memo, useMemo } from "react";
import { Line } from "@react-three/drei";
import * as THREE from "three";
import { TOKENS } from "../../lib/theme";
import type { Unit } from "../../lib/units";
import type { ResolvedTheme } from "../../state/store";
import { AXIS_GAP, labelMmPerPx, travelTitleAt } from "./camera";
import type { Extent } from "./geometry";
import { Label } from "./Label";
import { axisTicks, labelStep, tickLabel } from "./ticks";

/** The font sizes of the tick labels and of the titles (px). */
export const TICK_PX = 11;
const TITLE_PX = 13;
/** The steps between ticks on the floor and up the height (mm); the floor's grid has 100 mm. */
const FLOOR_STEP_MM = 200;
const HEIGHT_STEP_MM = 100;
/** The room a label needs on its axis, in label px: a line and the foreshortening of the view. */
const FLOOR_ROOM_PX = 30;
const HEIGHT_ROOM_PX = 18;
/** The widths of the axis lines and their ticks (px). */
const AXIS_WIDTH = 1.4;
const TICK_WIDTH = 1.2;

// Distances from the floor's edge, in label px so that they grow with the labels: the
// drawing's 30 mm, 25 mm, 70 mm and 145 mm, rounded for clear room around the texts.
const TICK_LENGTH = 6;
/** From an axis to the middle of its tick labels, and to its title. */
const TICK_LABEL_GAP = 16;
const TITLE_GAP = 36;
/** From the top of the height axis to its title at the right, as a share of the title's width. */
const HEIGHT_TITLE_GAP = 0.12;
/** The arrowhead: its length and half its width. */
const ARROW_LENGTH = 14;
const ARROW_HALF_WIDTH = 5;

type Point = [number, number, number];

interface Props {
  extent: Extent;
  unit: Unit;
  theme: ResolvedTheme;
}

/** Drawn again only when one of its props changes, not with every snapshot. */
export const Axes = memo(function Axes({ extent, unit, theme }: Props) {
  const { muted, "ink-2": ink2 } = TOKENS[theme];
  const { w, l, h } = extent;
  const k = labelMmPerPx(extent);

  const shape = useMemo(() => {
    const px = labelMmPerPx({ w, l, h });
    const [x0, x1, y0, y1] = [-w / 2, w / 2, -l / 2, l / 2];
    const front = y0 - AXIS_GAP * px;
    const right = x1 + AXIS_GAP * px;
    const tick = TICK_LENGTH * px;
    const across = axisTicks(x0, x1, FLOOR_STEP_MM);
    const along = axisTicks(y0, y1, FLOOR_STEP_MM);
    const up = axisTicks(0, h, HEIGHT_STEP_MM);
    const lines: Point[] = [
      [x0, front, 0], [x1, front, 0],
      [right, y0, 0], [right, y1, 0],
      [x0, front, 0], [x0, front, h],
    ];
    const ticks: Point[] = [
      ...across.flatMap((x): Point[] => [[x, front, 0], [x, front - tick, 0]]),
      ...along.flatMap((y): Point[] => [[right, y, 0], [right + tick, y, 0]]),
      ...up.flatMap((z): Point[] => [[x0, front, z], [x0 - tick, front, z]]),
    ];
    const tip = y1 + ARROW_LENGTH * px;
    const arrow = new Float32Array([
      right - ARROW_HALF_WIDTH * px, y1, 0,
      right + ARROW_HALF_WIDTH * px, y1, 0,
      right, tip, 0,
    ]);
    return { x0, front, right, across, along, up, lines, ticks, arrow };
  }, [w, l, h]);

  const { x0, front, right } = shape;
  const floorEvery = labelStep(FLOOR_STEP_MM, FLOOR_ROOM_PX * k);
  const heightEvery = labelStep(HEIGHT_STEP_MM, HEIGHT_ROOM_PX * k);
  // The thin strokes of small labels cover only part of a pixel; in `muted` they would be too faint.
  const tickProps = { px: TICK_PX, colour: ink2, mmPerPx: k };
  const titleProps = { px: TITLE_PX, bold: true, colour: ink2, mmPerPx: k };
  return (
    <group>
      <Line points={shape.lines} segments color={muted} lineWidth={AXIS_WIDTH} />
      <Line points={shape.ticks} segments color={muted} lineWidth={TICK_WIDTH} />
      <mesh>
        <bufferGeometry key={`${w} ${l}`}>
          <bufferAttribute attach="attributes-position" args={[shape.arrow, 3]} />
        </bufferGeometry>
        <meshBasicMaterial color={muted} side={THREE.DoubleSide} />
      </mesh>

      {shape.across.filter((x) => x % floorEvery === 0).map((x) => (
        <Label key={`x${x}`} text={tickLabel(x, unit)} at={[x, front - TICK_LABEL_GAP * k, 0]} {...tickProps} />
      ))}
      {shape.along.filter((y) => y % floorEvery === 0).map((y) => (
        <Label key={`y${y}`} text={tickLabel(y, unit)} at={[right + TICK_LABEL_GAP * k, y, 0]} {...tickProps} />
      ))}
      {shape.up.filter((z) => z % heightEvery === 0).map((z) => (
        <Label key={`z${z}`} text={tickLabel(z, unit)} at={[x0 - 1.5 * TICK_LENGTH * k, front, z]} anchor={[1, 0.5]} {...tickProps} />
      ))}

      <Label text={`across the belt, ${unit}`} at={[0, front - TITLE_GAP * k, 0]} anchor={[1, 0.5]} {...titleProps} />
      <Label text={`belt travel, ${unit}`} at={travelTitleAt(extent)} anchor={[0.65, -0.45]} {...titleProps} />
      <Label text={`height, ${unit}`} at={[x0, front, h]} anchor={[-HEIGHT_TITLE_GAP, 0.5]} {...titleProps} />
    </group>
  );
});
