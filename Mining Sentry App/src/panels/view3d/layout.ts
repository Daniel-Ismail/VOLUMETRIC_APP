// Where the texts of the 3D scene stand for the view in force: the numbers of the height beside
// their axis, and the titles and the sensor names on the canvas and clear of the other texts.

import { Matrix4, Vector4, type Camera, type Vector3 } from "three";
import type { Unit } from "../../lib/units";
import { FOV_DEG, TITLE_GAP, TRAVEL_TITLE_AT } from "./camera";
import { bodySize, type Extent, type Point } from "./geometry";
import { labelSize, mmPerPixel } from "./labels";
import { LEGEND_BAR } from "./Legend";
import { axisPlaces, labelSteps, projectCorners, type LabelSteps, type OnScreen, type Placement } from "./placement";
import { axisTicks, FLOOR_STEP_MM, HEIGHT_STEP_MM, tickLabel } from "./ticks";

/** The font sizes of the tick labels, and of the titles and the sensor names (px). */
export const TICK_PX = 11;
export const TITLE_PX = 13;

/** The camera's view of the scene as it stood when it was taken. */
export interface Eye {
  width: number;
  height: number;
  /** From the camera to the point it looks at (mm), and its height over the horizon (degrees). */
  distanceMm: number;
  elevationDeg: number;
  project(p: Point): OnScreen;
}

/** The view of `camera`, which looks at `target`, on a canvas of `width` × `height` px. */
export function eyeOf(camera: Camera, target: Vector3, width: number, height: number): Eye {
  // The controls have moved the camera since its last frame.
  camera.updateMatrixWorld();
  const view = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const distanceMm = camera.position.distanceTo(target);
  return {
    width,
    height,
    distanceMm,
    elevationDeg: (Math.asin((camera.position.z - target.z) / distanceMm) * 180) / Math.PI,
    project: ([x, y, z]) => {
      const p = new Vector4(x, y, z, 1).applyMatrix4(view);
      return { sx: ((1 + p.x / p.w) / 2) * width, sy: ((1 - p.y / p.w) / 2) * height, depth: p.w };
    },
  };
}

type Anchor = [number, number];

/** Where a text stands: a point of the scene, and the point of the text that sits there. */
export interface Spot {
  at: Point;
  anchor: Anchor;
  /** Which of its places the text has taken; 0 is its own. */
  choice: number;
}

type Place = Omit<Spot, "choice">;

/** The numbers of the height: one every so many mm, on the side of their axis that `side` points to on the screen. */
export interface HeightNumbers {
  every: number;
  side: [number, number];
}

export interface Layout {
  labelsEvery: LabelSteps;
  /** The floor is seen almost from the side: its labels stand under its axes, not beside them. */
  low: boolean;
  /** Null when the axis is too short for two numbers. */
  up: HeightNumbers | null;
  titles: { across: Spot; travel: Spot; height: Spot };
  sensors: Spot[];
}

export interface LayoutScene {
  extent: Extent;
  /** Each sensor's place across the belt, and half the side of a footprint (mm). */
  sx: number[];
  half: number;
  unit: Unit;
}

export function titleTexts(unit: Unit) {
  return { across: `across the belt, ${unit}`, travel: `belt travel, ${unit}`, height: `height, ${unit}` };
}

export const sensorName = (s: number) => `S${s + 1}`;

/** Seen from lower than this (degrees) the floor looks flat. */
const LOW_VIEW_DEG = 20;
/** Where a tick label and a title hold on to their place under an axis, in a low view: over their top. */
const LOW_TICK_ANCHOR = 1.2;
const LOW_TITLE_ANCHOR = 2.1;
/** From the top of the height axis to its title beside it, as a share of the title's width. */
const HEIGHT_TITLE_GAP = 0.12;
/** How far a sensor's name lies over the top of its body, as a share of the name's height. */
const NAME_LIFT = 0.25;
/** From the height axis to its numbers, and from other things to a text that had to move (px). */
const NUMBER_GAP = 7;
const MOVED_GAP = 8;
/** From the end of the travel axis to a title past its arrowhead (px). */
const PAST_ARROW = 24;

/** A sensor's name over its body. */
export function ownNamePlace(x: number, half: number, h: number): Place {
  return { at: [x, 0, h + bodySize(half).height / 2], anchor: [0.5, -NAME_LIFT] };
}

/** The place of a floor axis's tick labels in the text. */
export const floorTickAnchor = (low: boolean): Anchor => [0.5, low ? LOW_TICK_ANCHOR : 0.5];

interface Size {
  width: number;
  height: number;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** A title or a name, which no other may touch at all. */
  settled?: boolean;
}

function boxAt({ sx, sy }: OnScreen, [ax, ay]: Anchor, { width, height }: Size): Box {
  const left = sx - ax * width;
  const bottom = sy + ay * height;
  return { left, right: left + width, top: bottom - height, bottom };
}

/** The anchor that puts the middle of a text (`dx`, `dy`) px from its point, to the right and down. */
const offset = (dx: number, dy: number, { width, height }: Size): Anchor => [0.5 - dx / width, 0.5 + dy / height];

/** How deep two boxes lie in each other (px); 0 when they do not. */
function depthOf(a: Box, b: Box): number {
  const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return Math.max(0, Math.min(x, y));
}

/** The way from the axis to a number on its side `side`, by which the number clears the axis. */
export function numberAnchor([nx, ny]: [number, number], text: string): Anchor {
  const size = labelSize(text, TICK_PX, false);
  const way = NUMBER_GAP + (Math.abs(nx) * size.width + Math.abs(ny) * TICK_PX) / 2;
  return offset(nx * way, ny * way, size);
}

/** The free pixels around numbers side by side; a new step needs `STEP_SPARE` more, so that no step flickers. */
const NUMBER_ROOM = 3;
const STEP_SPARE = 3;
/** The numbers move to the other side of their axis only when they lie this much freer there (px): not for one of them alone. */
const SIDE_SPARE = 12;

/** The numbers beside the axis from `foot` to `top`, clear of each other and as clear of `taken` as can be. */
function heightNumbers(eye: Eye, points: Point[], unit: Unit, taken: Box[], held?: HeightNumbers | null): HeightNumbers | null {
  const h = points.length - 1;
  const spots = points.map((p) => eye.project(p));
  const sizes = points.map((p) => labelSize(tickLabel(p[2], unit), TICK_PX, false));
  const length = Math.hypot(spots[h].sx - spots[0].sx, spots[h].sy - spots[0].sy);
  if (h < 1 || length < 1) return null;

  const clear = (step: number, spare: number) => {
    for (let i = step; i <= h; i += step) {
      const [a, b] = [i - step, i];
      const room = NUMBER_ROOM + spare;
      const width = (sizes[a].width + sizes[b].width) / 2 + room;
      if (Math.abs(spots[a].sx - spots[b].sx) < width && Math.abs(spots[a].sy - spots[b].sy) < TICK_PX + room) return false;
    }
    return true;
  };
  // Round steps with two numbers at least, and as the last way out the two ends alone.
  const step = [1, 2, 5, 10, 20, 50].filter((n) => n < h).concat(h)
    .find((n) => clear(n, held?.every === n * HEIGHT_STEP_MM ? 0 : STEP_SPARE));
  if (step === undefined) return null;

  // The side to the left of the way up, and the other one.
  const [ux, uy] = [(spots[h].sx - spots[0].sx) / length, (spots[h].sy - spots[0].sy) / length];
  const round = (v: number) => Math.round(v * 100) / 100 + 0;
  const left: [number, number] = [round(uy), round(-ux)];
  const right: [number, number] = [round(-uy), round(ux)];
  const crowd = (side: [number, number]) => {
    let sum = 0;
    for (let i = 0; i <= h; i += step) {
      const box = boxAt(spots[i], numberAnchor(side, tickLabel(points[i][2], unit)), sizes[i]);
      sum += Math.max(0, ...taken.map((other) => depthOf(box, other)));
      sum += Math.max(0, -box.left) + Math.max(0, box.right - eye.width);
    }
    return sum;
  };
  const wasRight = held ? held.side[0] * right[0] + held.side[1] * right[1] > 0 : false;
  const gain = crowd(left) - crowd(right);
  const side = (gain > (wasRight ? 0 : SIDE_SPARE)) ? right : left;
  return { every: step * HEIGHT_STEP_MM, side };
}

/** A text's places cost so many px each, in their order, and an overlap so many times its depth. */
const PLACE_COST = 20;
const OVERLAP_COST = 40;
/** Touching a title or a name costs so much more (px). */
const SETTLED_COST = 400;
/** Where nothing is clear, another place has to be better by this (px). */
const HELD_BONUS = 10;
/** A text whose place still does moves only to one that is clear by this much more (px): about what a mouse pixel turns. */
const MOVE_ROOM = 6;
/** The place a text has counts as clear while no more than this of its edge touches another (px). */
const HELD_SLACK = 3;
/** The free edge of the canvas (px). */
const EDGE_PX = 1;
/** Two texts that settle stay so far apart (px). */
const APART_PX = 3;

/** How deep `box`, larger by `room` on every side, lies in each of `taken` (px); only those it touches. */
function overlaps({ left, right, top, bottom }: Box, taken: Box[], room = 0): { depth: number; settled?: boolean }[] {
  const box = { left: left - room, right: right + room, top: top - room, bottom: bottom + room };
  return taken.map((other) => ({ depth: depthOf(box, other), settled: other.settled })).filter(({ depth }) => depth > 0);
}

/**
 * The best of `places` for a text of `size`: moved onto the canvas where it would reach out of
 * it, clear of `taken`, and early in the list. Its box is then taken as well. A text stays where
 * `held` has it while that is clear, unless a better place is clear with room to spare: so a
 * mouse that trembles where a text has to move does not send it back and forth.
 */
function settle(eye: Eye, places: Place[], size: Size, taken: Box[], held?: Spot): Spot {
  const found = places.flatMap(({ at, anchor }, choice) => {
    const p = eye.project(at);
    if (p.depth <= 0) return [];
    const box = boxAt(p, anchor, size);
    // Whole pixels, so that a text that stays where it is is not drawn anew.
    const dx = Math.ceil(Math.max(0, EDGE_PX - box.left)) - Math.ceil(Math.max(0, box.right - eye.width + EDGE_PX));
    const dy = Math.ceil(Math.max(0, EDGE_PX - box.top)) - Math.ceil(Math.max(0, box.bottom - eye.height + EDGE_PX));
    const moved = { left: box.left + dx, right: box.right + dx, top: box.top + dy, bottom: box.bottom + dy };
    const isHeld = held?.choice === choice;
    let cost = choice * PLACE_COST + Math.abs(dx) + Math.abs(dy) - (isHeld ? HELD_BONUS : 0);
    for (const { depth, settled } of overlaps(moved, taken, isHeld ? -HELD_SLACK : 0)) cost += OVERLAP_COST * depth + (settled ? SETTLED_COST : 0);
    const shifted: Anchor = dx || dy ? [anchor[0] - dx / size.width, anchor[1] + dy / size.height] : anchor;
    return [{ cost, spot: { at, anchor: shifted, choice }, box: moved }];
  });
  if (found.length === 0) return { ...places[0], choice: 0 };
  const now = found.find(({ spot }) => spot.choice === held?.choice);
  const stays = now !== undefined && overlaps(now.box, taken, -HELD_SLACK).length === 0;
  const best = found
    .filter((f) => !stays || f === now || overlaps(f.box, taken, MOVE_ROOM).length === 0)
    .reduce((a, b) => (b.cost < a.cost ? b : a));
  const { left, right, top, bottom } = best.box;
  taken.push({ left: left - APART_PX, right: right + APART_PX, top: top - APART_PX, bottom: bottom + APART_PX, settled: true });
  return best.spot;
}

/** So many points of an axis stand for its line where a text looks for room. */
const LINE_POINTS = 24;
/** The free pixels a text looks for around the line. */
const LINE_ROOM_PX = 4;

function along(a: Point, b: Point): Point[] {
  return Array.from({ length: LINE_POINTS + 1 }, (_, i) => a.map((v, k) => v + ((b[k] - v) * i) / LINE_POINTS) as Point);
}

/** The shares of the half axis, from its middle, that a title tries after its own place. */
const TITLE_SHARES = [0.25, 0.5, 0.75, 1];

/**
 * The texts' places for the view of `eye` with the axes at `placement`. `previous` keeps the
 * texts from jumping back and forth between places that are as good as each other.
 */
export function layoutLabels(eye: Eye, scene: LayoutScene, placement: Placement, previous?: Layout): Layout {
  const { extent, sx, half, unit } = scene;
  const { w, l, h } = extent;
  const { acrossY, alongX } = placement;
  const k = mmPerPixel(eye.distanceMm, FOV_DEG, eye.height);
  const low = eye.elevationDeg < LOW_VIEW_DEG;
  const labelsEvery = labelSteps(placement, projectCorners(eye, extent, 0), extent);
  const { front, side, hx, hy, tickFront, tickSide } = axisPlaces(extent, placement, k);
  // Rounded to a millionth: the view's distance trembles in its last digits as the view turns.
  const point = (...p: Point): Point => p.map((v) => Math.round(v * 1e6) / 1e6) as Point;

  const visible = (p: OnScreen) => p.depth > 0 && p.sx >= 0 && p.sx <= eye.width && p.sy >= 0 && p.sy <= eye.height;
  const boxesOf = (line: OnScreen[]): Box[] =>
    line.filter((p) => p.depth > 0).map(({ sx: x, sy: y }) => ({
      left: x - LINE_ROOM_PX, right: x + LINE_ROOM_PX, top: y - LINE_ROOM_PX, bottom: y + LINE_ROOM_PX,
    }));
  const lines = {
    across: along([-w / 2, front, 0], [w / 2, front, 0]).map(eye.project),
    travel: along([side, -l / 2, 0], [side, l / 2, 0]).map(eye.project),
    height: along([hx, hy, 0], [hx, hy, h]).map(eye.project),
  };

  // The numbers of the floor stand fast; everything else finds its place around them.
  const floorNumbers = [
    ...axisTicks(-w / 2, w / 2, FLOOR_STEP_MM).filter((x) => x % labelsEvery.across === 0)
      .map((x) => ({ at: [x, tickFront, 0] as Point, text: tickLabel(x, unit) })),
    ...axisTicks(-l / 2, l / 2, FLOOR_STEP_MM).filter((y) => y % labelsEvery.along === 0)
      .map((y) => ({ at: [tickSide, y, 0] as Point, text: tickLabel(y, unit) })),
  ].map(({ at, text }) => boxAt(eye.project(at), floorTickAnchor(low), labelSize(text, TICK_PX, false)));
  const arrowTip = eye.project([side, l / 2 + (PAST_ARROW - MOVED_GAP) * k, 0]);
  const taken: Box[] = [
    ...floorNumbers,
    ...boxesOf([...lines.across, ...lines.travel, arrowTip]),
    legendBox(eye, unit, h),
  ];

  const rungs = axisTicks(0, h, HEIGHT_STEP_MM).map((z): Point => [hx, hy, z]);
  const up = heightNumbers(eye, rungs, unit, taken, previous?.up);
  if (up) {
    for (const p of rungs.filter(([, , z]) => z % up.every === 0)) {
      const text = tickLabel(p[2], unit);
      taken.push(boxAt(eye.project(p), numberAnchor(up.side, text), labelSize(text, TICK_PX, false)));
    }
  }
  taken.push(...boxesOf(lines.height));

  // The names of the sensors: over the body, else beside or under it.
  const bodySide = bodySize(half).side;
  const names: Box[] = [];
  const sensors = sx.map((x, s): Spot => {
    const size = labelSize(sensorName(s), TITLE_PX, true, true);
    const own = ownNamePlace(x, half, h);
    const body = eye.project([x, 0, h]);
    if (!visible(body)) return { ...own, choice: 0 };
    const reach = (bodySide * Math.SQRT1_2) / mmPerPixel(body.depth, FOV_DEG, eye.height) + MOVED_GAP / 2;
    const aside = reach + size.width / 2;
    const beside = [[aside, 0], [-aside, 0], [0, reach + size.height / 2]];
    const places = [own, ...beside.map(([dx, dy]): Place => ({ at: [x, 0, h], anchor: offset(dx, dy, size) }))];
    return settle(eye, places, size, names, previous?.sensors[s]);
  });
  taken.push(...names);

  const texts = titleTexts(unit);
  // Outwards from the near corner one floor axis lies to the left on the screen and the other to
  // the right; each title runs on that way, clear of its axis.
  const outward = acrossY === alongX ? 0 : 1;
  const titleY = low ? LOW_TITLE_ANCHOR : 0.5;

  /** The title of a floor axis: beside it at `own`, towards its middle and its ends, and past them. */
  const floorTitle = (
    name: "across" | "travel", own: number, anchorX: number, beside: (share: number) => Point, end: (share: -1 | 1) => Point,
  ): Spot => {
    const size = labelSize(texts[name], TITLE_PX, true);
    const natural: Place = { at: point(...beside(own)), anchor: [anchorX, titleY] };
    if (!lines[name].some(visible)) return { ...natural, choice: 0 };
    const shares = [0, ...TITLE_SHARES.flatMap((t) => [t, -t])].filter((t) => t !== own)
      .sort((a, b) => Math.abs(a - own) - Math.abs(b - own));
    const places = [natural, ...shares.map((t): Place => ({ at: point(...beside(t)), anchor: [anchorX, titleY] }))];
    const [from, to] = [eye.project(end(-1)), eye.project(end(1))];
    const length = Math.hypot(to.sx - from.sx, to.sy - from.sy);
    if (length > 1 && from.depth > 0 && to.depth > 0) {
      for (const share of [1, -1] as const) {
        const [ux, uy] = [(share * (to.sx - from.sx)) / length, (share * (to.sy - from.sy)) / length];
        const gap = name === "travel" && share === 1 ? PAST_ARROW : MOVED_GAP;
        // The least way along the axis by which the whole text lies past its end.
        const way = gap + Math.min(size.width / 2 / Math.abs(ux), size.height / 2 / Math.abs(uy));
        places.push({ at: point(...end(share)), anchor: offset(Math.round(ux * way), Math.round(uy * way), size) });
      }
    }
    return settle(eye, places, size, taken, previous?.titles[name]);
  };

  const heightTitle = (): Spot => {
    const size = labelSize(texts.height, TITLE_PX, true);
    const top = point(hx, hy, h);
    const own: Place = { at: top, anchor: [-HEIGHT_TITLE_GAP, 0.5] };
    if (!lines.height.some(visible)) return { ...own, choice: 0 };
    const [aside, above] = [size.width / 2 + MOVED_GAP, size.height / 2 + MOVED_GAP];
    const places = [[0, -above], [-aside, 0], [aside, -above], [-aside, -above], [aside, above], [-aside, above], [0, above]];
    // Past the numbers beside the top, and beside the middle and the foot of the axis.
    const past = aside + labelSize(tickLabel(h, unit), TICK_PX, false).width + NUMBER_GAP;
    const lower = [h / 2, 0].flatMap((z) =>
      [past, -past].map((dx): Place => ({ at: point(hx, hy, z), anchor: offset(dx, 0, size) })));
    return settle(eye, [
      own,
      ...places.map(([dx, dy]): Place => ({ at: top, anchor: offset(dx, dy, size) })),
      { at: top, anchor: offset(-past, 0, size) },
      ...lower,
    ], size, taken, previous?.titles.height);
  };

  const height = heightTitle();
  const across = floorTitle(
    "across", 0, outward,
    (t) => [(t * w) / 2, front + acrossY * TITLE_GAP * k, 0],
    (t) => [(t * w) / 2, front, 0],
  );
  const travel = floorTitle(
    "travel", acrossY * TRAVEL_TITLE_AT, 1 - outward,
    (t) => [side + alongX * TITLE_GAP * k, (t * l) / 2, 0],
    (t) => [side, (t * l) / 2, 0],
  );
  return { labelsEvery, low, up, titles: { across, travel, height }, sensors };
}

/** The colour legend over the canvas's top right corner, with the longest of its texts. */
function legendBox({ width }: Eye, unit: Unit, h: number): Box {
  const { width: bar, height, inset } = LEGEND_BAR;
  const text = labelSize(`${tickLabel(h, unit)} ${unit}`, TICK_PX, false);
  return {
    left: width - inset - bar - MOVED_GAP - text.width,
    right: width,
    top: inset - text.height / 2,
    bottom: inset + height + text.height / 2,
  };
}
