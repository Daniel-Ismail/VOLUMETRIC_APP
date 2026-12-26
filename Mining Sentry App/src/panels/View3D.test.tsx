import { useLayoutEffect, useState, type ReactNode } from "react";
import { act, render, screen } from "@testing-library/react";
import { Box3, PerspectiveCamera, Sprite, Vector3, type Mesh, type Object3D, type Scene, type SpriteMaterial } from "three";
import type { Snapshot } from "../backend/types";
import { useApp } from "../state/store";
import { fixtureSnapshot } from "./testing";
import View3D, { CameraRig } from "./View3D";
import { sceneRoot } from "./view3d/testing";

const three = vi.hoisted(() => ({
  size: { width: 1.2, height: 1 },
  camera: {} as import("three").PerspectiveCamera,
  invalidate: () => {},
  orbit: { enableDamping: true, update: () => {}, target: {} as import("three").Vector3 },
  controls: {} as { onStart(): void; onChange(): void; onEnd(): void; maxPolarAngle: number },
  scene: null as Scene | null,
}));

// jsdom has no WebGL: the canvas makes the scene's objects and draws no frame, and the controls
// of the mouse are called by hand.
vi.mock("@react-three/fiber", async (original) => ({
  ...(await original<typeof import("@react-three/fiber")>()),
  Canvas: ({ children }: { children: ReactNode }) => {
    const [root] = useState(sceneRoot);
    useLayoutEffect(() => {
      three.scene = root.render(children).getState().scene;
    });
    useLayoutEffect(() => () => root.unmount(), [root]);
    return <div data-testid="scene" />;
  },
  useThree: (pick: (s: unknown) => unknown) =>
    pick({ camera: three.camera, size: three.size, invalidate: three.invalidate, get: () => null }),
}));
vi.mock("@react-three/drei", () => ({
  OrbitControls: ({ ref, ...props }: { ref: { current: unknown } } & typeof three.controls) => {
    ref.current = three.orbit;
    three.controls = props;
    return null;
  },
  Line: () => null,
}));

beforeEach(() => {
  three.size = { width: 1.2, height: 1 };
  three.camera = new PerspectiveCamera(32, 1.2, 10, 1e6);
  three.camera.up.set(0, 0, 1);
  three.orbit.target = new Vector3();
  three.orbit.update = () => three.camera.lookAt(three.orbit.target);
  three.scene = null;
});

/** The window can draw WebGL 2; the texts of the scene are measured by their characters. */
function onlyWebGL2() {
  vi.stubGlobal("WebGL2RenderingContext", class {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) =>
    kind === "webgl2" ? {} : null) as never);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("shows the webgl message", () => {
  useApp.setState({ snapshot: fixtureSnapshot() });
  render(<View3D />);
  expect(screen.getByText("THE 3D VIEW NEEDS WEBGL 2")).toBeInTheDocument();
});

test("a snapshot without the arrays of the surface waits for data", () => {
  onlyWebGL2();
  const show = (change: (snap: Snapshot) => void) => {
    const snap = fixtureSnapshot();
    change(snap);
    act(() => useApp.setState({ snapshot: snap }));
  };
  show((snap) => delete (snap.arrays as Record<string, unknown>).ys);
  render(<View3D />);
  expect(screen.getByText("WAITING FOR DATA")).toBeInTheDocument();
  show((snap) => delete (snap.arrays as Record<string, unknown>).surface);
  expect(screen.getByText("WAITING FOR DATA")).toBeInTheDocument();
  show(() => {});
  expect(screen.queryByText("WAITING FOR DATA")).toBeNull();
  expect(screen.getByTestId("scene")).toBeInTheDocument();
});

test("a click leaves the default view to follow the card, a drag ends that until a reset", () => {
  const extent = { w: 1442, l: 742, h: 800 };
  const placed = vi.spyOn(three.camera.position, "set");
  const view = render(<CameraRig extent={extent} />);
  const resize = (aspect: number) => {
    three.size = { width: aspect, height: 1 };
    view.rerender(<CameraRig extent={extent} />);
  };
  expect(placed).toHaveBeenCalledTimes(1);
  // The first placing of the camera moves it too, and not by hand.
  three.controls.onChange();
  resize(1.4);
  expect(placed).toHaveBeenCalledTimes(2);
  three.controls.onStart();
  three.controls.onEnd();
  resize(1.6);
  expect(placed).toHaveBeenCalledTimes(3);

  three.controls.onStart();
  three.controls.onChange();
  three.controls.onEnd();
  resize(1.8);
  expect(placed).toHaveBeenCalledTimes(3);
  act(() => useApp.getState().requestResetView());
  expect(placed).toHaveBeenCalledTimes(4);
});

/** The view of the fixture on a canvas of 800 × 600 px, and its named objects. */
function showScene() {
  onlyWebGL2();
  three.size = { width: 800, height: 600 };
  useApp.setState({ snapshot: fixtureSnapshot(), coverage: true, mesh: true });
  render(<View3D />);
  return (name: string) => three.scene!.getObjectByName(name) as Object3D;
}

/** The camera on the same height at `azimuth` degrees, as the mouse would leave it. */
function turnTo(azimuth: number, zoom = 1) {
  const { camera, orbit, controls } = three;
  const [across, up] = [Math.hypot(camera.position.x, camera.position.y), camera.position.z];
  const a = (azimuth * Math.PI) / 180;
  camera.position.set(zoom * across * Math.cos(a), zoom * across * Math.sin(a), zoom * up);
  orbit.update();
  act(() => controls.onChange());
}

test("every label has the size of its text on the screen, near or far", () => {
  const object = showScene();
  const labels: Sprite[] = [];
  three.scene!.traverse((o) => {
    if (o instanceof Sprite) labels.push(o);
  });
  // The three titles, the three sensors and the ticks.
  expect(labels.length).toBeGreaterThan(9);
  for (const { material } of labels) expect((material as SpriteMaterial).sizeAttenuation).toBe(false);

  // A line of 13 px is 1.4 × 13 px high; the outline of a label has its room at the sides.
  const line = (13 * 1.4 * 2 * Math.tan((16 * Math.PI) / 180)) / 600;
  for (const name of ["across-title", "travel-title", "height-title", "sensor-label-1"]) {
    expect(object(name).scale.y, name).toBeCloseTo(line, 9);
  }
  turnTo(-43, 2);
  expect(object("travel-title").scale.y).toBeCloseTo(line, 9);
});

test("the axes stand at the near edges and the height at the left one, whichever way the view is turned", () => {
  const object = showScene();
  const where = () => {
    const [across, travel, height] = ["across-title", "travel-title", "height-title"].map((n) => object(n).position);
    return [Math.sign(across.y), Math.sign(travel.x), Math.sign(height.x), Math.sign(height.y)];
  };
  expect(where()).toEqual([-1, 1, -1, -1]);
  turnTo(-137);
  expect(where()).toEqual([-1, -1, -1, 1]);
  turnTo(137);
  expect(where()).toEqual([1, -1, 1, 1]);
  turnTo(43);
  expect(where()).toEqual([1, 1, 1, -1]);
});

test("a rail runs along either side of the floor, from its slab to 20 mm over the belt", () => {
  const object = showScene();
  const { n, spacing_mm, half_mm } = fixtureSnapshot();
  // The floor reaches 90 mm past the outer footprints.
  const floor = (n - 1) * spacing_mm + 2 * (half_mm + 90);
  for (const [name, side] of [["rail-left", -1], ["rail-right", 1]] as const) {
    const rail = new Box3().setFromObject(object(name));
    expect(rail.min.z).toBeCloseTo(-10, 6);
    expect(rail.max.z).toBeCloseTo(20, 6);
    expect(rail.max.x - rail.min.x).toBeCloseTo(20, 6);
    expect((rail.max.x + rail.min.x) / 2).toBeCloseTo(side * (floor / 2 + 10), 3);
  }
});

test("seen from above the height keeps numbers, seen from the side the floor's labels stand under it", () => {
  const object = showScene();
  const anchor = (name: string) => (object(name) as Sprite).center.toArray();
  const stand = (x: number, y: number, z: number) => {
    three.camera.position.set(x, y, z);
    three.orbit.update();
    act(() => three.controls.onChange());
  };
  expect(["across-title", "travel-title", "height-title"].map(anchor)).toEqual([[1, 0.5], [0, 0.5], [-0.12, 0.5]]);
  expect(object("height-100")).toBeDefined();
  stand(100, -200, 4000);
  expect(object("height-0")).toBeDefined();
  expect(object("height-100")).toBeUndefined();
  stand(2500, -2500, 500);
  expect(anchor("across-title")).toEqual([1, 2.1]);
  expect(object("height-100")).toBeDefined();
});

test("the arrowhead has bounds of its own at every place of its axis", () => {
  const object = showScene();
  const arrow = () => (object("travel-arrow") as Mesh).geometry;
  // The renderer works the bounds out once and keeps them with the geometry.
  arrow().computeBoundingSphere();
  expect(arrow().boundingSphere!.center.x).toBeGreaterThan(0);
  turnTo(-137);
  const { boundingSphere } = arrow();
  if (boundingSphere) expect(boundingSphere.center.x).toBeLessThan(0);
  expect(arrow().attributes.position.getX(2)).toBeLessThan(0);
});

test("the gap between an axis and its title keeps its size on the screen as the view zooms", () => {
  const object = showScene();
  const { ys } = fixtureSnapshot().arrays;
  // The floor reaches 40 mm past the measured belt.
  const edge = (ys[ys.length - 1] - ys[0]) / 2 + 40;
  const gap = () => -object("across-title").position.y - edge;
  const before = gap();
  expect(before).toBeGreaterThan(0);
  // Twice as far from the floor's middle; the target lies a little above it.
  const d = () => three.camera.position.distanceTo(three.orbit.target);
  const from = d();
  turnTo(-43, 2);
  expect(gap() / before).toBeCloseTo(d() / from, 6);
});

test("the camera is kept above the floor", () => {
  render(<CameraRig extent={{ w: 1442, l: 742, h: 800 }} />);
  expect(three.controls.maxPolarAngle).toBeCloseTo((88 * Math.PI) / 180, 9);
});

test("the default view places its texts afresh; only a view turned by hand holds them where they are", () => {
  const onView = vi.fn();
  const rig = () => <CameraRig extent={extent} onView={onView} />;
  const extent = { w: 1442, l: 742, h: 800 };
  const turned = () => onView.mock.lastCall![1];
  const { rerender } = render(rig());
  expect(turned()).toBe(false);
  three.size = { width: 709, height: 543 };
  rerender(rig());
  expect(turned()).toBe(false);

  act(() => {
    three.controls.onStart();
    three.controls.onChange();
    three.controls.onEnd();
    // What is left of the drag moves the view on.
    three.controls.onChange();
  });
  expect(turned()).toBe(true);

  act(() => useApp.getState().requestResetView());
  act(() => three.controls.onChange());
  expect(turned()).toBe(false);
});
