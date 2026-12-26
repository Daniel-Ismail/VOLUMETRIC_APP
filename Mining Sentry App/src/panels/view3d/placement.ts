// Where the axes stand for the view in force: the axes of the floor on its near edges, the height
// on its left corner, so that the surface never hides them; and how far apart their labels are.

import type { Extent } from "./geometry";
import { FLOOR_STEP_MM, HEIGHT_STEP_MM, labelStep } from "./ticks";

/** A corner of the floor: its signs across and along the belt, and its place on the screen (px). */
export interface ProjectedCorner {
  x: -1 | 1;
  y: -1 | 1;
  /** To the right and downwards. */
  sx: number;
  sy: number;
  /** Its distance in front of the camera (mm). */
  depth: number;
}

export interface Placement {
  /** The edge the axis across the belt runs along: the front (−1) or the back (1). */
  acrossY: -1 | 1;
  /** The side the axis of the belt's travel runs along: the left (−1) or the right (1). */
  alongX: -1 | 1;
  /** The corner the height axis stands on. */
  heightCorner: { x: -1 | 1; y: -1 | 1 };
}

/** Places closer than this on the screen (px) count as level, so that no axis flickers. */
const LEVEL_PX = 1;

/** The side of `along` whose edge lies lower on the screen; undefined when both are level. */
function lowerSide(corners: readonly ProjectedCorner[], along: "x" | "y"): -1 | 1 | undefined {
  const mean = (side: -1 | 1) => {
    const edge = corners.filter((c) => c[along] === side);
    return edge.reduce((sum, c) => sum + c.sy, 0) / edge.length;
  };
  const difference = mean(1) - mean(-1);
  if (Math.abs(difference) < LEVEL_PX) return undefined;
  return difference > 0 ? 1 : -1;
}

/**
 * The axes' places for the floor's four `corners`; where two places are level the axis stays
 * where `previous` has it, at first at −1.
 */
export function axisPlacement(corners: readonly ProjectedCorner[], previous?: Placement): Placement {
  const left = Math.min(...corners.map((c) => c.sx));
  const leftmost = corners.filter((c) => c.sx - left < LEVEL_PX);
  const at = (corner: Placement["heightCorner"]) => leftmost.find((c) => c.x === corner.x && c.y === corner.y);
  const { x, y } = (previous && at(previous.heightCorner)) ?? at({ x: -1, y: -1 }) ?? leftmost[0];
  return {
    acrossY: lowerSide(corners, "y") ?? previous?.acrossY ?? -1,
    alongX: lowerSide(corners, "x") ?? previous?.alongX ?? -1,
    heightCorner: { x, y },
  };
}

/** The steps of the labels along the three axes (mm). */
export interface LabelSteps {
  across: number;
  along: number;
  /** Null when the height is seen from so far above that its axis leans over and cannot be read. */
  up: number | null;
}

/** The room a tick's label needs on the screen (px): beside the next one, or above it. */
const LABEL_WIDTH_PX = 30;
const LABEL_LINE_PX = 15;

/** The height axis leans over when its top lies this much further aside than up on the screen. */
const LEANING = 0.5;

/** The least distance (mm) between two labels on an axis of `length_mm` seen from `a` to `b`. */
function labelRoom(a: ProjectedCorner, b: ProjectedCorner, length_mm: number): number {
  const fitting = Math.max(Math.abs(b.sx - a.sx) / LABEL_WIDTH_PX, Math.abs(b.sy - a.sy) / LABEL_LINE_PX);
  return length_mm / fitting;
}

/**
 * How far apart the labels stand on the axes at `placement`, so that they stay apart however
 * short an axis looks. `floor` and `roof` are the corners on the belt and at the belt height.
 */
export function labelSteps(
  { acrossY, alongX, heightCorner }: Placement,
  floor: readonly ProjectedCorner[],
  roof: readonly ProjectedCorner[],
  { w, l, h }: Extent,
): LabelSteps {
  const corner = (of: readonly ProjectedCorner[], x: number, y: number) => of.find((c) => c.x === x && c.y === y)!;
  const [foot, top] = [floor, roof].map((of) => corner(of, heightCorner.x, heightCorner.y));
  const leaning = Math.abs(top.sx - foot.sx) > LEANING * Math.abs(top.sy - foot.sy);
  return {
    across: labelStep(FLOOR_STEP_MM, labelRoom(corner(floor, -1, acrossY), corner(floor, 1, acrossY), w)),
    along: labelStep(FLOOR_STEP_MM, labelRoom(corner(floor, alongX, -1), corner(floor, alongX, 1), l)),
    up: leaning ? null : labelStep(HEIGHT_STEP_MM, labelRoom(foot, top, h)),
  };
}
