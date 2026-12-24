import { PerspectiveCamera, Vector3 } from "three";
import {
  clampDistance, DEFAULT_AZIMUTH_DEG, defaultPose, FAR_MM, FOV_DEG, framedPoints, labelMmPerPx, travelTitleAt, TRAVEL_TITLE_REACH,
} from "./camera";

const extent = { w: 1442, l: 743, h: 800 };
const RAD = Math.PI / 180;

function distance({ position, target }: ReturnType<typeof defaultPose>): number {
  return Math.hypot(...position.map((v, i) => v - target[i]));
}

test("defaultPose looks from the front right above", () => {
  const p = defaultPose(extent, 16 / 9);
  const [x, y, z] = p.position;
  expect(x).toBeGreaterThan(0);
  expect(y).toBeLessThan(0);
  expect(z).toBeGreaterThan(0);
  // At the middle of the belt, low over the floor.
  expect(p.target.map((v) => v + 0)).toEqual([0, 0, expect.any(Number)]);
  expect(p.target[2]).toBeGreaterThanOrEqual(0);
  expect(p.target[2]).toBeLessThan(0.2 * extent.h);

  const d = distance(p);
  expect(Math.atan2(y, x) / RAD).toBeCloseTo(-43, 6);
  expect(Math.asin((z - p.target[2]) / d) / RAD).toBeCloseTo(37, 6);
  expect(clampDistance(d, extent)).toBe(d);
});

/** Where `points` land in the default view of `aspect`: −1 to 1 from edge to edge. */
function projected(points: [number, number, number][], aspect: number): Vector3[] {
  const { position, target } = defaultPose(extent, aspect);
  const camera = new PerspectiveCamera(FOV_DEG, aspect, 10, 1e5);
  camera.up.set(0, 0, 1);
  camera.position.set(...position);
  camera.lookAt(...target);
  camera.updateMatrixWorld();
  return points.map((p) => new Vector3(...p).project(camera));
}

test.each([0.8, 1.36, 1.6, 1.84])("the floor and the height axis fill nine tenths of a view of aspect %s", (aspect) => {
  const points = framedPoints(extent);
  // The floor's four corners and the top of the height axis at the front left.
  expect(points).toHaveLength(5);
  expect(points).toContainEqual([-721, -371.5, 800]);
  const reach = Math.max(...projected(points, aspect).map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))));
  expect(reach).toBeLessThanOrEqual(0.9 + 1e-6);
  // The right end of the travel title stays in view too; one of the two touches its limit.
  const a = DEFAULT_AZIMUTH_DEG * RAD;
  const right = TRAVEL_TITLE_REACH * labelMmPerPx(extent);
  const [x, y, z] = travelTitleAt(extent);
  const [end] = projected([[x - right * Math.sin(a), y + right * Math.cos(a), z]], aspect);
  expect(end.x).toBeLessThanOrEqual(0.98 + 1e-6);
  expect(Math.max(reach / 0.9, end.x / 0.98)).toBeCloseTo(1, 6);
  if (aspect > 1.3) expect(reach).toBeCloseTo(0.9, 6);
});

test("label px are screen px on a card 470 px wide in the smallest window", () => {
  const d = distance(defaultPose(extent, 1.84));
  expect((386 * labelMmPerPx(extent)) / (2 * d * Math.tan((FOV_DEG / 2) * RAD))).toBeCloseTo(1, 6);
});

test("the camera stays between 0.6 and 3 times the default distance", () => {
  const d = distance(defaultPose(extent, 470 / 386));
  expect(clampDistance(0, extent)).toBeCloseTo(0.6 * d, 6);
  expect(clampDistance(Infinity, extent)).toBeCloseTo(3 * d, 6);
});

test("the far plane lies behind the scene at the widest zoom of the largest belt", () => {
  // Eight sensors 10 m apart at 10 m.
  const extent = { w: 90_000, l: 9_000, h: 10_000 };
  const reach = clampDistance(Infinity, extent) + Math.hypot(extent.w, extent.l, extent.h);
  expect(FAR_MM).toBeGreaterThan(reach);
});
