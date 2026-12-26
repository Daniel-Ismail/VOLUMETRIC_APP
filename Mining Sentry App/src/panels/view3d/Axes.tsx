// The axes of the 3D scene, on the edges of the floor that the placement names: across the belt
// along its near edge, the belt's travel along its near side with an arrowhead, and the height at
// its left corner up to the belt height.

import { memo, useMemo } from "react";
import { Line } from "@react-three/drei";
import * as THREE from "three";
import { TOKENS } from "../../lib/theme";
import type { Unit } from "../../lib/units";
import type { ResolvedTheme } from "../../state/store";
import { AXIS_GAP, TITLE_GAP, TRAVEL_TITLE_AT } from "./camera";
import { RAIL_WIDTH_MM, type Extent } from "./geometry";
import { Label } from "./Label";
import { useLabelView } from "./labelView";
import type { LabelSteps, Placement } from "./placement";
import { axisTicks, FLOOR_STEP_MM, HEIGHT_STEP_MM, tickLabel } from "./ticks";

/** The font sizes of the tick labels and of the titles (px). */
export const TICK_PX = 11;
const TITLE_PX = 13;
/** The widths of the axis lines and their ticks (px). */
const AXIS_WIDTH = 1.4;
const TICK_WIDTH = 1.2;

// Lengths on the screen (px) at the point the camera looks at, as the labels have them.
const TICK_LENGTH = 6;
/** From an axis to the middle of its tick labels. */
const TICK_LABEL_GAP = 16;
/** Where a tick label and a title hold on to their place under an axis, in a low view: over their top. */
const LOW_TICK_ANCHOR = 1.2;
const LOW_TITLE_ANCHOR = 2.1;
/** From the top of the height axis to its title beside it, as a share of the title's width. */
const HEIGHT_TITLE_GAP = 0.12;
/** The arrowhead: its length and half its width. */
const ARROW_LENGTH = 14;
const ARROW_HALF_WIDTH = 5;

type Point = [number, number, number];

interface Props {
  extent: Extent;
  unit: Unit;
  theme: ResolvedTheme;
  placement: Placement;
  labelsEvery: LabelSteps;
  /** The floor is seen almost from the side: its labels stand under its axes. */
  low: boolean;
}

/** Drawn again only when one of its props or the scale of the view changes, not with every snapshot. */
export const Axes = memo(function Axes({ extent, unit, theme, placement, labelsEvery, low }: Props) {
  const { muted, "ink-2": ink2 } = TOKENS[theme];
  const { w, l, h } = extent;
  const { mmPerPx: k } = useLabelView();
  const { acrossY, alongX, heightCorner } = placement;

  const shape = useMemo(() => {
    const [x0, x1, y0, y1] = [-w / 2, w / 2, -l / 2, l / 2];
    // Beside the floor; the travel axis beyond the rail, which would hide it.
    const front = acrossY * (l / 2 + AXIS_GAP * k);
    const side = alongX * (w / 2 + RAIL_WIDTH_MM + AXIS_GAP * k);
    // The height axis rises from the end of the axis that starts at its corner.
    const [hx, hy] = heightCorner.y === acrossY ? [(heightCorner.x * w) / 2, front] : [side, (heightCorner.y * l) / 2];
    const tick = TICK_LENGTH * k;
    const across = axisTicks(x0, x1, FLOOR_STEP_MM);
    const along = axisTicks(y0, y1, FLOOR_STEP_MM);
    const up = axisTicks(0, h, HEIGHT_STEP_MM);
    const lines: Point[] = [
      [x0, front, 0], [x1, front, 0],
      [side, y0, 0], [side, y1, 0],
      [hx, hy, 0], [hx, hy, h],
    ];
    const ticks: Point[] = [
      ...across.flatMap((x): Point[] => [[x, front, 0], [x, front + acrossY * tick, 0]]),
      ...along.flatMap((y): Point[] => [[side, y, 0], [side + alongX * tick, y, 0]]),
      ...up.flatMap((z): Point[] => [[hx, hy, z], [hx + heightCorner.x * tick, hy, z]]),
    ];
    const arrow = new Float32Array([
      side - ARROW_HALF_WIDTH * k, y1, 0,
      side + ARROW_HALF_WIDTH * k, y1, 0,
      side, y1 + ARROW_LENGTH * k, 0,
    ]);
    return { front, side, hx, hy, across, along, up, lines, ticks, arrow };
  }, [w, l, h, k, acrossY, alongX, heightCorner]);

  const { front, side, hx, hy } = shape;
  // Outwards from the near corner one floor axis lies to the left on the screen and the other to
  // the right; each title runs on that way, clear of its axis.
  const acrossAnchor: [number, number] = [acrossY === alongX ? 0 : 1, low ? LOW_TITLE_ANCHOR : 0.5];
  const travelAnchor: [number, number] = [1 - acrossAnchor[0], acrossAnchor[1]];
  const floorTickAnchor: [number, number] = [0.5, low ? LOW_TICK_ANCHOR : 0.5];
  // A leaning height axis runs from its top to the right, where its labels and its title would stand.
  const { up: upEvery } = labelsEvery;
  const heightAnchor: [number, number] = [upEvery === null ? 1 + HEIGHT_TITLE_GAP : -HEIGHT_TITLE_GAP, 0.5];
  // The thin strokes of small labels cover only part of a pixel; in `muted` they would be too faint.
  const tickProps = { px: TICK_PX, colour: ink2 };
  const titleProps = { px: TITLE_PX, bold: true, colour: ink2 };
  return (
    <group>
      <Line points={shape.lines} segments color={muted} lineWidth={AXIS_WIDTH} />
      <Line points={shape.ticks} segments color={muted} lineWidth={TICK_WIDTH} />
      <mesh>
        <bufferGeometry>
          <bufferAttribute key={shape.arrow.join(" ")} attach="attributes-position" args={[shape.arrow, 3]} />
        </bufferGeometry>
        <meshBasicMaterial color={muted} side={THREE.DoubleSide} />
      </mesh>

      {shape.across.filter((x) => x % labelsEvery.across === 0).map((x) => (
        <Label key={`x${x}`} text={tickLabel(x, unit)} at={[x, front + acrossY * TICK_LABEL_GAP * k, 0]} anchor={floorTickAnchor} {...tickProps} />
      ))}
      {shape.along.filter((y) => y % labelsEvery.along === 0).map((y) => (
        <Label key={`y${y}`} text={tickLabel(y, unit)} at={[side + alongX * TICK_LABEL_GAP * k, y, 0]} anchor={floorTickAnchor} {...tickProps} />
      ))}
      {shape.up.filter((z) => upEvery !== null && z % upEvery === 0).map((z) => (
        <Label key={`z${z}`} text={tickLabel(z, unit)} at={[hx + heightCorner.x * 1.5 * TICK_LENGTH * k, hy, z]} anchor={[1, 0.5]} {...tickProps} />
      ))}

      <Label
        name="across-title"
        text={`across the belt, ${unit}`}
        at={[0, front + acrossY * TITLE_GAP * k, 0]}
        anchor={acrossAnchor}
        {...titleProps}
      />
      <Label
        name="travel-title"
        text={`belt travel, ${unit}`}
        at={[side + alongX * TITLE_GAP * k, (acrossY * TRAVEL_TITLE_AT * l) / 2, 0]}
        anchor={travelAnchor}
        {...titleProps}
      />
      <Label name="height-title" text={`height, ${unit}`} at={[hx, hy, h]} anchor={heightAnchor} {...titleProps} />
    </group>
  );
});
