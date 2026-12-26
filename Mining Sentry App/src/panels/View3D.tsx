// The belt in 3D: the lit height surface over the floor, the axes and the legend; the camera
// orbits with the mouse. The world is the viewer's: x across the belt, y along it, z up, in mm.

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import type { Snapshot } from "../backend/types";
import { chartFont } from "../lib/chartAxes";
import { resolvePalette } from "../lib/palette";
import { TOKENS } from "../lib/theme";
import type { Unit } from "../lib/units";
import { useApp } from "../state/store";
import { CAPTURE_HEADER, composeView3D, registerView3DCapture } from "./capture";
import { sensorColor } from "./sensors";
import { Axes, TICK_PX } from "./view3d/Axes";
import { clampDistance, defaultPose, FAR_MM, FOV_DEG, MAX_POLAR_DEG, NEAR_MM } from "./view3d/camera";
import { Floor } from "./view3d/Floor";
import { floorExtent, type Extent } from "./view3d/geometry";
import { clearLabelCache } from "./view3d/labels";
import { FIRST_VIEW, LabelViewContext, type LabelView } from "./view3d/labelView";
import { Legend, type LegendSpec } from "./view3d/Legend";
import { axisPlacement, labelSteps, type LabelSteps, type Placement, type ProjectedCorner } from "./view3d/placement";
import { Sensors } from "./view3d/Sensors";
import { Surface, type SurfaceArrays } from "./view3d/Surface";
import { FLOOR_STEP_MM, HEIGHT_STEP_MM } from "./view3d/ticks";

// z is up in this world; the orbit controls take their up from the camera when they are made.
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

export { useLabelView, type LabelView } from "./view3d/labelView";

const TITLE = "Belt in 3D";

/** Whether this window can draw WebGL 2. */
function hasWebGL2(): boolean {
  if (typeof WebGL2RenderingContext === "undefined") return false;
  try {
    return document.createElement("canvas").getContext("webgl2") !== null;
  } catch {
    return false;
  }
}

/**
 * Counts up once the page's font has loaded, if it had not at first: the texts drawn before
 * that carry another font and are drawn again.
 */
function useFontLoads(): number {
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    const font = chartFont(TICK_PX);
    if (!document.fonts || document.fonts.check(font)) return;
    let gone = false;
    document.fonts
      .load(font)
      .then(() => {
        if (gone) return;
        clearLabelCache();
        setLoads((n) => n + 1);
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, []);
  return loads;
}

/**
 * Snapshot's picture while the view is open: a fresh frame of the scene over its background,
 * with the title, the subtitle, the overlay and the legend drawn over it.
 */
function Capture({ snap, legend }: { snap: Snapshot; legend: LegendSpec }) {
  const get = useThree((s) => s.get);
  const latest = useRef({ snap, legend });
  latest.current = { snap, legend };
  useEffect(
    () =>
      registerView3DCapture(() => {
        const { gl, scene, camera, size } = get();
        gl.render(scene, camera);
        const src = gl.domElement;
        const out = document.createElement("canvas");
        out.width = src.width;
        const dpr = src.width / size.width;
        out.height = src.height + Math.round(CAPTURE_HEADER * dpr);
        const ctx = out.getContext("2d");
        if (!ctx) return null;
        const { snap: now, legend: shown } = latest.current;
        const c = TOKENS[useApp.getState().resolvedTheme];
        composeView3D(ctx, src, {
          width: src.width,
          height: out.height,
          dpr,
          background: [c["scene-top"], c["scene-bottom"]],
          title: TITLE,
          subtitle: now.subtitle_3d,
          overlay: now.overlay,
          legend: shown,
          colours: { ink: c.ink, muted: c.muted, raised: c.chrome, line: c["control-line"], warn: c.warn },
        });
        return out.toDataURL("image/png");
      }),
    [get],
  );
  return null;
}

/** The corners over the floor's at the height `z`, as `camera` shows them on a canvas of `width` × `height` px. */
function projectCorners({ w, l }: Extent, z: number, camera: THREE.Camera, width: number, height: number): ProjectedCorner[] {
  const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
  return signs.map(([x, y]) => {
    const p = new THREE.Vector3((x * w) / 2, (y * l) / 2, z).applyMatrix4(camera.matrixWorldInverse);
    const depth = -p.z;
    p.applyMatrix4(camera.projectionMatrix);
    return { x, y, sx: ((1 + p.x) / 2) * width, sy: ((1 - p.y) / 2) * height, depth };
  });
}

/** Told of every move of the camera and every new size of the canvas; the elevation is the camera's over the floor. */
type OnView = (view: LabelView, floor: ProjectedCorner[], roof: ProjectedCorner[], elevationDeg: number) => void;

/**
 * Mouse orbiting, and the default view at start, on a new geometry and on every reset; until the
 * camera is moved by hand the default view also follows the size of the card.
 */
export function CameraRig({ extent, onView }: { extent: Extent; onView?: OnView }) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const camera = useThree((s) => s.camera);
  const { width, height } = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const reset = useApp((s) => s.resetViewRequested);
  /** The reset and the geometry the camera was last moved by hand under. */
  const moved = useRef<{ reset: number; extent: Extent } | null>(null);
  /** The mouse holds the view: a click that moves nothing leaves the default view in force. */
  const held = useRef(false);

  const report = useCallback(() => {
    const target = controls.current?.target;
    if (!target) return;
    const distanceMm = camera.position.distanceTo(target);
    // The controls have moved the camera since its last frame.
    camera.updateMatrixWorld();
    const [floor, roof] = [0, extent.h].map((z) => projectCorners(extent, z, camera, width, height));
    const elevationDeg = THREE.MathUtils.radToDeg(Math.asin((camera.position.z - target.z) / distanceMm));
    onView?.({ fovDeg: FOV_DEG, heightPx: height, distanceMm }, floor, roof, elevationDeg);
  }, [camera, extent, width, height, onView]);

  useEffect(() => {
    const orbit = controls.current;
    if (!orbit) return;
    if (moved.current?.reset === reset && moved.current.extent === extent) return;
    const { position, target } = defaultPose(extent, width / height, height);
    // An update without damping uses up what is left of a drag, which would move the view on.
    orbit.enableDamping = false;
    orbit.update();
    camera.position.set(...position);
    orbit.target.set(...target);
    orbit.update();
    orbit.enableDamping = true;
    invalidate();
  }, [reset, extent, width, height, camera, invalidate]);

  // After the camera has been placed: the controls keep quiet about a change of the canvas alone.
  useEffect(report, [report]);

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      onStart={() => {
        held.current = true;
      }}
      onChange={() => {
        if (held.current) moved.current = { reset, extent };
        report();
      }}
      onEnd={() => {
        held.current = false;
      }}
      minDistance={clampDistance(0, extent)}
      maxDistance={clampDistance(Infinity, extent)}
      maxPolarAngle={THREE.MathUtils.degToRad(MAX_POLAR_DEG)}
    />
  );
}

/** Zooming by less than this share changes no label. */
const SAME_DISTANCE = 1e-3;

function sameView(a: LabelView, b: LabelView): boolean {
  return (
    a.fovDeg === b.fovDeg && a.heightPx === b.heightPx &&
    Math.abs(a.distanceMm - b.distanceMm) < SAME_DISTANCE * a.distanceMm
  );
}

interface AxesView {
  placement: Placement;
  labelsEvery: LabelSteps;
  low: boolean;
}

/** Seen from lower than this the floor looks so flat that its labels go under its axes, not beside them. */
const LOW_VIEW_DEG = 20;

/** The axes in the default view. */
const FIRST_AXES: AxesView = {
  placement: { acrossY: -1, alongX: 1, heightCorner: { x: -1, y: -1 } },
  labelsEvery: { across: FLOOR_STEP_MM, along: FLOOR_STEP_MM, up: HEIGHT_STEP_MM },
  low: false,
};

/** The camera, and what follows it: labels of one size, and axes on the near edges. */
function Viewed({ extent, children }: { extent: Extent; children: (axes: AxesView) => ReactNode }) {
  const [view, setView] = useState(FIRST_VIEW);
  const [axes, setAxes] = useState(FIRST_AXES);
  // Turning the view changes neither until an axis has to move; only then is anything drawn anew.
  const follow = useCallback<OnView>((next, floor, roof, elevationDeg) => {
    setView((held) => (sameView(held, next) ? held : next));
    // A corner behind the camera has no place on the screen.
    if ([...floor, ...roof].some((c) => c.depth <= 0)) return;
    setAxes((held) => {
      const placement = axisPlacement(floor, held.placement);
      const placed = { placement, labelsEvery: labelSteps(placement, floor, roof, extent), low: elevationDeg < LOW_VIEW_DEG };
      return JSON.stringify(placed) === JSON.stringify(held) ? held : placed;
    });
  }, [extent]);
  return (
    <LabelViewContext value={view}>
      {children(axes)}
      <CameraRig extent={extent} onView={follow} />
    </LabelViewContext>
  );
}

function Message({ children }: { children: string }) {
  return (
    <div className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
      {children}
    </div>
  );
}

/** The arrays the scene is drawn from; null when the snapshot does not carry them whole. */
function surfaceArrays({ arrays }: Snapshot): SurfaceArrays | null {
  const { surface, xs, ys } = arrays;
  const whole =
    surface instanceof Float32Array && xs instanceof Float32Array && ys instanceof Float32Array &&
    surface.length > 0 && surface.length === xs.length * ys.length;
  return whole ? { surface, xs, ys } : null;
}

function Scene({ snap, arrays }: { snap: Snapshot; arrays: SurfaceArrays }) {
  const settings = useApp((s) => s.settings);
  const [lo, hi] = useApp((s) => s.range);
  const coverage = useApp((s) => s.coverage);
  const mesh = useApp((s) => s.mesh);
  const theme = useApp((s) => s.resolvedTheme);
  const fontLoads = useFontLoads();
  const { n, h_mm: h, half_mm: half, spacing_mm: spacing } = snap;
  const { ys } = arrays;

  // The scene's shape changes only with the geometry, not with every snapshot.
  const { sx, extent } = useMemo(() => {
    const places = Array.from({ length: n }, (_, s) => (s - (n - 1) / 2) * spacing);
    return { sx: places, extent: floorExtent(places, half, ys, h) };
    // The rows of the mesh follow from half.
  }, [n, h, half, spacing]);
  const sensorColours = useMemo(() => sx.map((_, s) => sensorColor(s, theme)), [sx, theme]);

  const unit = (settings?.units ?? snap.unit) as Unit;
  const palette = resolvePalette(snap.palette, theme === "dark");
  const legend: LegendSpec = { palette, lo, hi, unit };

  return (
    // Its own stacking context keeps the legend under the sheets and the toasts.
    <div
      className="relative isolate h-full min-h-0 overflow-hidden rounded-md"
      style={{ background: "linear-gradient(var(--ms-scene-top), var(--ms-scene-bottom))" }}
    >
      {/* Flat: no tone mapping, so that the colours are the palette's and the theme's own. */}
      <Canvas
        flat
        frameloop="demand"
        gl={{ preserveDrawingBuffer: true, antialias: true, alpha: true }}
        camera={{ fov: FOV_DEG, near: NEAR_MM, far: FAR_MM }}
        onCreated={({ gl }) => {
          gl.domElement.dataset.snapshot = "";
        }}
      >
        <Floor half_mm={half} sx={sx} ys={ys} theme={theme} coverage={coverage} sensorColours={sensorColours} />
        <Surface {...arrays} palette={palette} lo={lo} hi={hi} mesh={mesh} theme={theme} />
        <Viewed extent={extent}>
          {(axes) => (
            <group key={fontLoads}>
              <Axes extent={extent} unit={unit} theme={theme} {...axes} />
              <Sensors sx={sx} half={half} h={h} coverage={coverage} theme={theme} />
            </group>
          )}
        </Viewed>
        <Capture snap={snap} legend={legend} />
      </Canvas>
      <Legend {...legend} />
    </div>
  );
}

export default function View3D() {
  const snap = useApp((s) => s.snapshot);
  const [webgl] = useState(hasWebGL2);
  if (!webgl) return <Message>THE 3D VIEW NEEDS WEBGL 2</Message>;
  const arrays = snap && surfaceArrays(snap);
  if (!arrays) return <Message>WAITING FOR DATA</Message>;
  return <Scene snap={snap} arrays={arrays} />;
}
