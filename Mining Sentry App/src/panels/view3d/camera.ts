// The default view of the 3D scene and the limits of its zoom. The world is x across the belt,
// y along it, z up, in mm, with the floor's centre at the origin.

import { RAIL_WIDTH_MM, type Extent } from "./geometry";
import { mmPerPixel } from "./labels";

/** The camera stands at the front right (degrees from the x axis towards the y axis). */
export const DEFAULT_AZIMUTH_DEG = -43;
/** Its height over the horizon (degrees). */
export const DEFAULT_ELEVATION_DEG = 37;
/** The view's angle from top to bottom (degrees). */
export const FOV_DEG = 32;
/** The camera may stand straight above the belt but not under it (degrees from straight above). */
export const MAX_POLAR_DEG = 88;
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

/** From the floor's edge, or the rail along it, to the axis beside it (px). */
export const AXIS_GAP = 7;
/** From an axis of the floor to its title (px). */
export const TITLE_GAP = 36;
/** Where the title of the belt's travel stands: this far from the middle of its edge to the near end. */
export const TRAVEL_TITLE_AT = 0.7;
/** How far that title reaches to the right and downwards (px), and how near the view's edge it may come. */
export const TRAVEL_TITLE_REACH = 92;
export const TRAVEL_TITLE_DROP = 9;
const TITLE_FILL = 0.98;
/** In the default view the labels never take more than this share of the way to the view's edge. */
const LABEL_SHARE = 0.6;

type Point = [number, number, number];

/** What the default view frames: the floor's corners and the top of the height axis. */
export function framedPoints({ w, l, h }: Extent): Point[] {
  const [x, y] = [w / 2, l / 2];
  return [[-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0], [-x, -y, h]];
}

/** The half of the view from its middle to its edge at a distance of 1, across and up. */
const halfView = (aspect: number, fill: number) => {
  const up = fill * Math.tan(rad(FOV_DEG / 2));
  return { across: up * aspect, up };
};

/** `p` along the axes of the default view, from its target: to the right, up and towards the camera. */
function inView([x, y, z]: Point, extent: Extent): { right: number; up: number; near: number } {
  const e = rad(DEFAULT_ELEVATION_DEG);
  const a = rad(DEFAULT_AZIMUTH_DEG);
  const dz = z - TARGET_HEIGHT * extent.h;
  const out = x * Math.cos(a) + y * Math.sin(a);
  return {
    right: y * Math.cos(a) - x * Math.sin(a),
    up: dz * Math.cos(e) - out * Math.sin(e),
    near: out * Math.cos(e) + dz * Math.sin(e),
  };
}

/** The distance from the target at which the floor and the height axis fill the view. */
function floorDistance(extent: Extent, aspect: number): number {
  const half = halfView(aspect, FILL);
  return Math.max(
    ...framedPoints(extent).map((p) => {
      const { right, up, near } = inView(p, extent);
      return near + Math.max(Math.abs(right) / half.across, Math.abs(up) / half.up);
    }),
  );
}

/** The distance from the target at which the right end or the foot of the travel title touches its limit. */
function titleDistance(extent: Extent, aspect: number, heightPx: number): number {
  const half = halfView(aspect, TITLE_FILL);
  const anchor = inView([extent.w / 2 + RAIL_WIDTH_MM, (-TRAVEL_TITLE_AT * extent.l) / 2, 0], extent);
  // The gap and the title have their size on the screen, so in mm they grow with the distance.
  const a = rad(DEFAULT_AZIMUTH_DEG);
  const gap = AXIS_GAP + TITLE_GAP;
  const e = rad(DEFAULT_ELEVATION_DEG);
  const right = -gap * Math.sin(a) + TRAVEL_TITLE_REACH;
  const down = gap * Math.cos(a) * Math.sin(e) + TRAVEL_TITLE_DROP;
  const near = gap * Math.cos(a) * Math.cos(e);
  const k = mmPerPixel(1, FOV_DEG, heightPx);
  const at = (mm: number, px: number) => (anchor.near + mm) / (1 - Math.min(LABEL_SHARE, (near + px) * k));
  return Math.max(at(anchor.right / half.across, right / half.across), at(-anchor.up / half.up, down / half.up));
}

/**
 * Where the camera stands and what it looks at, for a view `heightPx` pixels high and `aspect`
 * times as wide.
 */
export function defaultPose(
  extent: Extent,
  aspect: number,
  heightPx = REFERENCE_VIEW.height,
): { position: Point; target: Point } {
  // The nearest the camera can stand with the floor, the height axis and the travel title in view.
  const d = Math.max(floorDistance(extent, aspect), titleDistance(extent, aspect, heightPx));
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
  const { aspect, height } = REFERENCE_VIEW;
  const base = Math.max(floorDistance(extent, aspect), titleDistance(extent, aspect, height));
  return Math.min(FARTHEST * base, Math.max(NEAREST * base, d));
}
