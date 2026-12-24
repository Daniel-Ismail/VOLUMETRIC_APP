import type { ReactNode } from "react";
import { act, render, screen } from "@testing-library/react";
import type { Snapshot } from "../backend/types";
import { useApp } from "../state/store";
import { fixtureSnapshot } from "./testing";
import View3D, { CameraRig } from "./View3D";

const three = vi.hoisted(() => ({
  aspect: 1.2,
  camera: { position: { set: vi.fn() } },
  invalidate: () => {},
  orbit: { enableDamping: true, update: () => {}, target: { set: () => {} } },
  controls: {} as { onStart(): void; onChange(): void; onEnd(): void },
}));

// jsdom has no WebGL: the canvas draws nothing, and the controls of the mouse are called by hand.
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children: _ }: { children: ReactNode }) => <div data-testid="scene" />,
  useThree: (pick: (s: unknown) => unknown) =>
    pick({ camera: three.camera, size: { width: three.aspect, height: 1 }, invalidate: three.invalidate }),
}));
vi.mock("@react-three/drei", () => ({
  OrbitControls: ({ ref, ...props }: { ref: { current: unknown } } & typeof three.controls) => {
    ref.current = three.orbit;
    three.controls = props;
    return null;
  },
  Line: () => null,
}));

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
  vi.stubGlobal("WebGL2RenderingContext", class {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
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
  const placed = three.camera.position.set;
  placed.mockClear();
  const view = render(<CameraRig extent={extent} />);
  const resize = (aspect: number) => {
    three.aspect = aspect;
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
