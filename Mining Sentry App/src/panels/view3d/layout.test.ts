import { PerspectiveCamera, Vector3 } from "three";
import { defaultPose, FOV_DEG } from "./camera";
import type { Extent } from "./geometry";
import { labelSize, mmPerPixel } from "./labels";
import { eyeOf, layoutLabels, type Layout, type Spot } from "./layout";
import { axisPlaces, axisPlacement, projectCorners, type Placement } from "./placement";
import { axisTicks, tickLabel } from "./ticks";

const extent: Extent = { w: 1442, l: 743, h: 800 };
const sx = [-300, 0, 300];
const half = 331;
const RAD = Math.PI / 180;
const CANVASES = [[709, 522], [709, 386]] as const;

/** The default view of a canvas, turned to `azimuth` and `elevation` around the point it looks at. */
function turned(width: number, height: number, azimuth: number, elevation: number) {
  const { position, target } = defaultPose(extent, width / height, height);
  const at = new Vector3(...target);
  const d = new Vector3(...position).distanceTo(at);
  const camera = new PerspectiveCamera(FOV_DEG, width / height, 10, 1e6);
  camera.up.set(0, 0, 1);
  // The controls stop just short of straight above.
  const e = Math.min(elevation, 89.99) * RAD;
  camera.position.set(d * Math.cos(e) * Math.cos(azimuth * RAD), d * Math.cos(e) * Math.sin(azimuth * RAD), d * Math.sin(e)).add(at);
  camera.lookAt(at);
  camera.updateMatrixWorld();
  return { camera, eye: eyeOf(camera, at, width, height) };
}

interface Box { left: number; right: number; top: number; bottom: number }

/** Where a label lands on the canvas: worked out here from the camera alone. */
function boxOf(camera: PerspectiveCamera, width: number, height: number, { at, anchor }: Spot, text: string, px: number, halo = false): Box {
  const p = new Vector3(...at).project(camera);
  const size = labelSize(text, px, true, halo);
  const left = ((1 + p.x) / 2) * width - anchor[0] * size.width;
  const bottom = ((1 - p.y) / 2) * height + anchor[1] * size.height;
  return { left, right: left + size.width, top: bottom - size.height, bottom };
}

const inside = (b: Box, width: number, height: number) => b.left >= 0 && b.right <= width && b.top >= 0 && b.bottom <= height;
const overlap = (a: Box, b: Box) => Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top);

/** Every pose of a sweep around the belt, each drawn after the one before it. */
function sweep(elevations: number[], see: (pose: {
  name: string; width: number; height: number; camera: PerspectiveCamera; placement: Placement; layout: Layout; k: number;
}) => void) {
  for (const [width, height] of CANVASES) {
    for (const elevation of elevations) {
      let placement: Placement | undefined;
      let layout: Layout | undefined;
      for (let azimuth = -180; azimuth < 180; azimuth += 3) {
        const { camera, eye } = turned(width, height, azimuth, elevation);
        placement = axisPlacement(projectCorners(eye, extent, 0), placement);
        layout = layoutLabels(eye, { extent, sx, half, unit: "mm" }, placement, layout);
        const k = mmPerPixel(eye.distanceMm, FOV_DEG, height);
        see({ name: `${width}×${height}, ${azimuth}° at ${elevation}°`, width, height, camera, placement, layout, k });
      }
    }
  }
}

test("the titles and the sensor names stay on the canvas however the view is turned", () => {
  const out: string[] = [];
  const crossing: string[] = [];
  sweep([2, 10, 20, 30, 37, 50, 60, 70, 80, 90], ({ name, width, height, camera, layout }) => {
    const titles = [
      boxOf(camera, width, height, layout.titles.across, "across the belt, mm", 13),
      boxOf(camera, width, height, layout.titles.travel, "belt travel, mm", 13),
      boxOf(camera, width, height, layout.titles.height, "height, mm", 13),
    ];
    const names = layout.sensors.map((spot, s) => boxOf(camera, width, height, spot, `S${s + 1}`, 13, true));
    [...titles, ...names].forEach((b, i) => {
      if (!inside(b, width, height)) out.push(`${name}: ${i}`);
    });
    for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) if (overlap(titles[a], titles[b])) crossing.push(name);
  });
  expect(out).toEqual([]);
  expect(crossing).toEqual([]);
});

test("the height axis keeps its numbers, clear of each other, however it leans", () => {
  const bare: string[] = [];
  const touching: string[] = [];
  let long = 0;
  sweep([37, 60, 70, 85, 90], ({ name, width, height, camera, placement, layout, k }) => {
    const { hx, hy } = axisPlaces(extent, placement, k);
    const screen = (z: number) => {
      const p = new Vector3(hx, hy, z).project(camera);
      return [((1 + p.x) / 2) * width, ((1 - p.y) / 2) * height];
    };
    const [[x0, y0], [x1, y1]] = [screen(0), screen(extent.h)];
    const { up } = layout;
    const numbers = up ? axisTicks(0, extent.h, 100).filter((z) => z % up.every === 0) : [];
    if (Math.hypot(x1 - x0, y1 - y0) > 60) {
      long++;
      if (numbers.length < 2) bare.push(name);
    }
    // Beside one another all numbers hold on to the axis alike, so the least room decides.
    for (let i = 1; i < numbers.length; i++) {
      const [a, b] = [screen(numbers[i - 1]), screen(numbers[i])];
      const [m, n] = [numbers[i - 1], numbers[i]].map((z) => labelSize(tickLabel(z, "mm"), 11, false));
      if (Math.abs(a[0] - b[0]) < Math.min(m.width, n.width) && Math.abs(a[1] - b[1]) < 11) touching.push(name);
    }
  });
  expect(long).toBeGreaterThan(400);
  expect(bare).toEqual([]);
  expect(touching).toEqual([]);
});

test("in the default view every text stands at its own place, also after the view was turned", () => {
  for (const [width, height] of CANVASES) {
    const see = (azimuth: number, elevation: number, before?: { placement: Placement; layout: Layout }) => {
      const { eye } = turned(width, height, azimuth, elevation);
      const placement = axisPlacement(projectCorners(eye, extent, 0), before?.placement);
      return { placement, layout: layoutLabels(eye, { extent, sx, half, unit: "mm" }, placement, before?.layout) };
    };
    const first = see(-43, 37);
    const { titles, sensors, up } = first.layout;
    expect([titles.across.anchor, titles.travel.anchor, titles.height.anchor]).toEqual([[1, 0.5], [0, 0.5], [-0.12, 0.5]]);
    expect([titles.across, titles.travel, titles.height, ...sensors].map((s) => s.choice)).toEqual([0, 0, 0, 0, 0, 0]);
    // On the low canvas the first name slides a pixel down, onto the canvas.
    if (height === 522) expect(sensors.map((s) => s.anchor)).toEqual(sx.map(() => [0.5, -0.25]));
    expect(up?.every).toBe(100);
    for (const [azimuth, elevation] of [[-130, 37], [90, 5], [20, 90]]) {
      expect(see(-43, 37, see(azimuth, elevation, first))).toEqual(first);
    }
  }
});

test("the numbers of the height do not come and go while the view trembles", () => {
  // At some elevation the step changes; a tenth of a degree back and forth must not change it again.
  let before: Layout | undefined;
  let placement: Placement | undefined;
  const at = (elevation: number) => {
    const { eye } = turned(709, 522, -60, elevation);
    placement = axisPlacement(projectCorners(eye, extent, 0), placement);
    before = layoutLabels(eye, { extent, sx, half, unit: "mm" }, placement, before);
    return before.up?.every ?? null;
  };
  let changes = 0;
  for (let elevation = 37; elevation < 89; elevation += 0.1) {
    const held = at(elevation - 0.1);
    const every = at(elevation);
    if (every === held) continue;
    changes++;
    for (let i = 0; i < 4; i++) {
      expect(at(elevation - 0.1)).toBe(every);
      expect(at(elevation)).toBe(every);
    }
  }
  expect(changes).toBeGreaterThan(0);
});

test("the titles do not jump back and forth while the mouse trembles", () => {
  // One pixel of the mouse turns the view by a whole turn over the height of the canvas.
  const jumping: string[] = [];
  let changes = 0;
  for (const [width, height] of CANVASES) {
    const step = 360 / height;
    for (const elevation of [25, 37, 65]) {
      let placement: Placement | undefined;
      let layout: Layout | undefined;
      const at = (azimuth: number) => {
        const { eye } = turned(width, height, azimuth, elevation);
        placement = axisPlacement(projectCorners(eye, extent, 0), placement);
        layout = layoutLabels(eye, { extent, sx, half, unit: "mm" }, placement, layout);
        const { across, travel, height: up } = layout.titles;
        const axes = JSON.stringify(placement);
        return { axes, titles: [across, travel, up].map((t) => t.choice).join(" ") };
      };
      let before = at(-180);
      for (let n = 1; n < height; n++) {
        const azimuth = -180 + n * step;
        const now = at(azimuth);
        // With an axis that changes its edge its title goes too.
        if (now.titles !== before.titles && now.axes === before.axes) {
          changes++;
          // Back and forth over the place where a title has moved: it has settled by then.
          const seen = [-step, 0, -step, 0].map((turn) => at(azimuth + turn).titles);
          if (new Set(seen).size > 1) jumping.push(`${width}×${height}, ${azimuth.toFixed(1)}° at ${elevation}°: ${seen.join(" | ")}`);
        }
        before = at(azimuth);
      }
    }
  }
  expect(changes).toBeGreaterThan(0);
  expect(jumping).toEqual([]);
});
