// The default view of the 3D scene and the limits of its zoom. The world is x across the belt,
// y along it, z up, in mm, with the floor's centre at the origin.

import type { Extent } from "./geometry";

/** The camera stands at the front right (degrees from the x axis towards the y axis). */
export const DEFAULT_AZIMUTH_DEG = -43;
/** Its height over the horizon (degrees). */
export const DEFAULT_ELEVATION_DEG = 37;
/** The view's angle from top to bottom (degrees). */
export const FOV_DEG = 32;
/** The depths the camera sees (mm): from closer than the zoom allows to past the largest belt. */
export const NEAR_MM = 10;
export const FAR_MM = 1e6;

/** The share of the view, from its middle to its edge, that the floor and the height axis take. */
const FILL = 0.9;
/**
 * The camera looks at this share of the belt height above the floor's centre: it leaves as much
 * room above the height axis as below the labels at the front.
 */
const TARGET_HEIGHT = 0.15;
/** The zoom's limits as multiples of the default distance. */
const NEAREST = 0.6;
const FARTHEST = 3;

const rad = (deg: number) => (deg * Math.PI) / 180;

/** The shape of the view on a card 470 px wide in the smallest window, 386 px high. */
const REFERENCE_VIEW = { aspect: 470 / 386, height: 386 };

/** From the floor's edge to the axis beside it, in label px. */
export const AXIS_GAP = 7;
/** From the floor's far edge to the travel title's anchor, past the arrowhead, in label px. */
const TRAVEL_TITLE_GAP = 34;
/** How far that title reaches to the right of its anchor (label px), and how near the view's edge. */
export const TRAVEL_TITLE_REACH = 34;
const TITLE_FILL = 0.98;

type Point = [number, number, number];

/** What the default view frames: the floor's corners and the top of the height axis. */
export function framedPoints({ w, l, h }: Extent): Point[] {
  const [x, y] = [w / 2, l / 2];
  return [[-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0], [-x, -y, h]];
}

/**
 * The distance from the target at which `p`, and what reaches `right` mm to its right, lies
 * within `fill` of a view of `aspect`.
 */
function distanceFor([x, y, z]: Point, extent: Extent, aspect: number, fill: number, right = 0): number {
  const e = rad(DEFAULT_ELEVATION_DEG);
  const a = rad(DEFAULT_AZIMUTH_DEG);
  const dz = z - TARGET_HEIGHT * extent.h;
  // The point from the target, along the view's axes: to the right, up and towards the camera.
  const out = x * Math.cos(a) + y * Math.sin(a);
  const across = y * Math.cos(a) - x * Math.sin(a) + right;
  const up = dz * Math.cos(e) - out * Math.sin(e);
  const near = out * Math.cos(e) + dz * Math.sin(e);
  const half = fill * Math.tan(rad(FOV_DEG / 2));
  return near + Math.max(Math.abs(across) / (half * aspect), Math.abs(up) / half);
}

function floorDistance(extent: Extent, aspect: number): number {
  return Math.max(...framedPoints(extent).map((p) => distanceFor(p, extent, aspect, FILL)));
}

/**
 * The size of one label px in the scene (mm): labels have their nominal size in the default view
 * of the reference card, and grow with the view. With three sensors at 800 mm it is 4.4 mm.
 */
export function labelMmPerPx(extent: Extent): number {
  return (2 * Math.tan(rad(FOV_DEG / 2)) * floorDistance(extent, REFERENCE_VIEW.aspect)) / REFERENCE_VIEW.height;
}

/** Where the title of the belt's travel stands: past the arrowhead of its axis. */
export function travelTitleAt(extent: Extent): Point {
  const k = labelMmPerPx(extent);
  return [extent.w / 2 + AXIS_GAP * k, extent.l / 2 + TRAVEL_TITLE_GAP * k, 0];
}

/** The nearest the camera can stand with the floor, the height axis and the travel title in view. */
function defaultDistance(extent: Extent, aspect: number): number {
  const reach = TRAVEL_TITLE_REACH * labelMmPerPx(extent);
  return Math.max(
    floorDistance(extent, aspect),
    distanceFor(travelTitleAt(extent), extent, aspect, TITLE_FILL, reach),
  );
}

/** Where the camera stands and what it looks at, for a view `aspect` times as wide as high. */
export function defaultPose(
  extent: Extent,
  aspect: number,
): { position: Point; target: Point } {
  const d = defaultDistance(extent, aspect);
  const e = rad(DEFAULT_ELEVATION_DEG);
  const a = rad(DEFAULT_AZIMUTH_DEG);
  const z = TARGET_HEIGHT * extent.h;
  return {
    position: [d * Math.cos(e) * Math.cos(a), d * Math.cos(e) * Math.sin(a), z + d * Math.sin(e)],
    target: [0, 0, z],
  };
}

/** `d` within the zoom's limits: 0.6 to 3 times the default distance on the reference card. */
export function clampDistance(d: number, extent: Extent): number {
  const base = defaultDistance(extent, REFERENCE_VIEW.aspect);
  return Math.min(FARTHEST * base, Math.max(NEAREST * base, d));
}
