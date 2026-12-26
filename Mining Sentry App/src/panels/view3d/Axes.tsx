// The axes of the 3D scene, on the edges of the floor that the placement names: across the belt
// along its near edge, the belt's travel along its near side with an arrowhead, and the height at
// its left corner up to the belt height.

import { memo, useMemo } from "react";
import { Line } from "@react-three/drei";
import * as THREE from "three";
import { TOKENS } from "../../lib/theme";
import type { Unit } from "../../lib/units";
import type { ResolvedTheme } from "../../state/store";
import type { Extent, Point } from "./geometry";
import { Label } from "./Label";
import { useLabelView } from "./labelView";
import { floorTickAnchor, numberAnchor, TICK_PX, TITLE_PX, titleTexts, type Layout } from "./layout";
import { axisPlaces, type Placement } from "./placement";
import { axisTicks, FLOOR_STEP_MM, HEIGHT_STEP_MM, tickLabel } from "./ticks";

/** The widths of the axis lines and their ticks (px). */
const AXIS_WIDTH = 1.4;
const TICK_WIDTH = 1.2;

// Lengths on the screen (px) at the point the camera looks at, as the labels have them.
const TICK_LENGTH = 6;
/** The arrowhead: its length and half its width. */
const ARROW_LENGTH = 14;
const ARROW_HALF_WIDTH = 5;

interface Props {
  extent: Extent;
  unit: Unit;
  theme: ResolvedTheme;
  placement: Placement;
  layout: Layout;
}

/** Drawn again only when one of its props or the scale of the view changes, not with every snapshot. */
export const Axes = memo(function Axes({ extent, unit, theme, placement, layout }: Props) {
  const { muted, "ink-2": ink2 } = TOKENS[theme];
  const { w, l, h } = extent;
  const { mmPerPx: k } = useLabelView();
  const { acrossY, alongX, heightCorner } = placement;
  const { labelsEvery, low, up, titles } = layout;

  const shape = useMemo(() => {
    const [x0, x1, y0, y1] = [-w / 2, w / 2, -l / 2, l / 2];
    const places = axisPlaces(extent, placement, k);
    const { front, side, hx, hy } = places;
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
    return { ...places, across, along, up, lines, ticks, arrow };
  }, [extent, k, placement]);

  const { hx, hy, tickFront, tickSide } = shape;
  const texts = titleTexts(unit);
  // The thin strokes of small labels cover only part of a pixel; in `muted` they would be too faint.
  const tickProps = { px: TICK_PX, colour: ink2 };
  const titleProps = { px: TITLE_PX, bold: true, colour: ink2 };
  return (
    <group>
      <Line points={shape.lines} segments color={muted} lineWidth={AXIS_WIDTH} />
      <Line points={shape.ticks} segments color={muted} lineWidth={TICK_WIDTH} />
      <mesh name="travel-arrow">
        {/* Made anew when the axis moves: three keeps the bounds of a geometry it has drawn. */}
        <bufferGeometry key={shape.arrow.join(" ")}>
          <bufferAttribute attach="attributes-position" args={[shape.arrow, 3]} />
        </bufferGeometry>
        <meshBasicMaterial color={muted} side={THREE.DoubleSide} />
      </mesh>

      {shape.across.filter((x) => x % labelsEvery.across === 0).map((x) => (
        <Label key={`x${x}`} text={tickLabel(x, unit)} at={[x, tickFront, 0]} anchor={floorTickAnchor(low)} {...tickProps} />
      ))}
      {shape.along.filter((y) => y % labelsEvery.along === 0).map((y) => (
        <Label key={`y${y}`} text={tickLabel(y, unit)} at={[tickSide, y, 0]} anchor={floorTickAnchor(low)} {...tickProps} />
      ))}
      {up && shape.up.filter((z) => z % up.every === 0).map((z) => {
        const text = tickLabel(z, unit);
        return <Label key={`z${z}`} name={`height-${z}`} text={text} at={[hx, hy, z]} anchor={numberAnchor(up.side, text)} {...tickProps} />;
      })}

      <Label name="across-title" text={texts.across} at={titles.across.at} anchor={titles.across.anchor} {...titleProps} />
      <Label name="travel-title" text={texts.travel} at={titles.travel.at} anchor={titles.travel.anchor} {...titleProps} />
      <Label name="height-title" text={texts.height} at={titles.height.at} anchor={titles.height.anchor} {...titleProps} />
    </group>
  );
});
