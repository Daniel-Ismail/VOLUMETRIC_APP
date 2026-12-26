// Where the axes stand for the view in force: the axes of the floor on its near edges, the height
// on its left corner, so that the surface never hides them; and how far apart their labels are.

import { AXIS_GAP } from "./camera";
import { RAIL_WIDTH_MM, type Extent, type Point } from "./geometry";
import { FLOOR_STEP_MM, labelStep } from "./ticks";

/** A place on the screen (px), to the right and downwards, and its distance in front of the camera (mm). */
export interface OnScreen {
  sx: number;
  sy: number;
  depth: number;
}

/** A corner of the floor: its signs across and along the belt, and its place on the screen. */
export interface ProjectedCorner extends OnScreen {
  x: -1 | 1;
  y: -1 | 1;
}

/** The floor's corners at the height `z`, as `eye` shows them. */
export function projectCorners(eye: { project(p: Point): OnScreen }, { w, l }: Extent, z: number): ProjectedCorner[] {
  const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
  return signs.map(([x, y]) => ({ x, y, ...eye.project([(x * w) / 2, (y * l) / 2, z]) }));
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

/** From a floor axis to the middle of its tick labels (px). */
const TICK_LABEL_GAP = 16;

/**
 * Where the axes at `placement` run, with `k` mm to a px: the axis across the belt at y = `front`,
 * the travel axis at x = `side`, the height axis over (`hx`, `hy`), and the floor's tick labels
 * at y = `tickFront` and x = `tickSide`.
 */
export function axisPlaces({ w, l }: Extent, { acrossY, alongX, heightCorner: { x, y } }: Placement, k: number) {
  const front = acrossY * (l / 2 + AXIS_GAP * k);
  // Beyond the rail, which would hide it.
  const side = alongX * (w / 2 + RAIL_WIDTH_MM + AXIS_GAP * k);
  // The height axis rises from the end of a floor axis at its corner; seen from straight above
  // its corner may touch neither for a moment.
  let [hx, hy] = [(x * w) / 2, (y * l) / 2];
  if (y === acrossY) hy = front;
  else if (x === alongX) hx = side;
  return { front, side, hx, hy, tickFront: front + acrossY * TICK_LABEL_GAP * k, tickSide: side + alongX * TICK_LABEL_GAP * k };
}

/** The steps of the labels along the axes of the floor (mm). */
export interface LabelSteps {
  across: number;
  along: number;
}

/** The room a tick's label needs on the screen (px): beside the next one, or above it. */
const LABEL_WIDTH_PX = 30;
const LABEL_LINE_PX = 15;

/** The least distance (mm) between two labels on an axis of `length_mm` seen from `a` to `b`. */
function labelRoom(a: ProjectedCorner, b: ProjectedCorner, length_mm: number): number {
  const fitting = Math.max(Math.abs(b.sx - a.sx) / LABEL_WIDTH_PX, Math.abs(b.sy - a.sy) / LABEL_LINE_PX);
  return length_mm / fitting;
}

/** How far apart the labels stand on the floor's axes at `placement`, so that they stay apart however short an axis looks. */
export function labelSteps({ acrossY, alongX }: Placement, floor: readonly ProjectedCorner[], { w, l }: Extent): LabelSteps {
  const corner = (x: number, y: number) => floor.find((c) => c.x === x && c.y === y)!;
  return {
    across: labelStep(FLOOR_STEP_MM, labelRoom(corner(-1, acrossY), corner(1, acrossY), w)),
    along: labelStep(FLOOR_STEP_MM, labelRoom(corner(alongX, -1), corner(alongX, 1), l)),
  };
}
