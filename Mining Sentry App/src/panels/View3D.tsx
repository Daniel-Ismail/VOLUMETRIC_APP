// 3D VIEW: the belt, the sensors with their coverage, and the height surface in the palette,
// shaded by its slope; the camera orbits with the mouse. The world is the viewer's: x across
// the belt, y along it, z up, in mm.

import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { Html, Line, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import type { Snapshot } from "../backend/types";
import { g6 } from "../lib/format";
import { resolvePalette } from "../lib/palette";
import { themeColour } from "../lib/theme";
import { niceTicks } from "../lib/ticks";
import { UNITS, type Unit } from "../lib/units";
import { useApp, type ResolvedTheme } from "../state/store";
import { composeView3D, LABEL_FAMILY, registerView3DCapture } from "./capture";
import { sensorColor } from "./sensors";
import { Surface } from "./view3d/Surface";

// z is up in this world; the orbit controls take their up from the camera when they are made.
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

/** The camera's default view (degrees), as the viewer's. */
const ELEV_DEG = 26;
const AZIM_DEG = -62;
const FOV_DEG = 30;
/** Labels stay under the dock's floating panels and the toasts. */
const LABEL_Z: [number, number] = [10, 0];

/** The shape of the scene: what changes it only with the geometry, not with the data. */
interface Frame {
  n: number;
  h: number;
  half: number;
  /** Each sensor's x (mm). */
  sx: number[];
  x0: number;
  x1: number;
  pad: number;
  /** The y limits: ±1.45 × half. */
  yl: number;
}

function frameOf(snap: Snapshot): Frame {
  const xs = snap.arrays.xs;
  const x0 = xs[0];
  const x1 = xs[xs.length - 1];
  const sx = Array.from({ length: snap.n }, (_, s) => (s - (snap.n - 1) / 2) * snap.spacing_mm);
  return { n: snap.n, h: snap.h_mm, half: snap.half_mm, sx, x0, x1, pad: 0.18 * (x1 - x0), yl: 1.45 * snap.half_mm };
}

/** Where the arrow of travel runs: left of the belt. */
function arrowX(f: Frame): number {
  return f.x0 - f.pad * 0.8;
}

/** Whether this window can draw WebGL 2. */
function hasWebGL2(): boolean {
  if (typeof WebGL2RenderingContext === "undefined") return false;
  try {
    return document.createElement("canvas").getContext("webgl2") !== null;
  } catch {
    return false;
  }
}

const TITLE = "3D HEIGHT MAP";

/** A text of the scene: where it is anchored, centred, and how it is written. */
interface SceneLabel {
  text: string;
  at: [number, number, number];
  colour: string;
  font: string;
}

/** The limits of the axes (mm), as the viewer's: x with its padding, ±1.45·half, 0..1.1·H. */
function limits(f: Frame) {
  return { x0: f.x0 - f.pad, x1: f.x1 + f.pad, y: f.yl, z: 1.1 * f.h };
}

/**
 * Every label of the scene: the travel arrow, each sensor's name, the axis names and the
 * ticks on round numbers of the display unit (5 bins, `.6g`), in the colours of `theme`.
 */
function labelsOf(f: Frame, unit: Unit, theme: ResolvedTheme): SceneLabel[] {
  const small = `11px ${LABEL_FAMILY}`;
  const tiny = `10px ${LABEL_FAMILY}`;
  const muted = themeColour("muted");
  const u = UNITS[unit].f;
  const lim = limits(f);
  const span = lim.x1 - lim.x0;
  const tick = (v: number, at: [number, number, number]): SceneLabel => ({ text: g6(v), at, colour: muted, font: tiny });
  return [
    ...niceTicks(lim.x0 / u, lim.x1 / u, 5).map((v) => tick(v, [v * u, -lim.y - 0.1 * f.half, 0])),
    ...niceTicks(-lim.y / u, lim.y / u, 5).map((v) => tick(v, [lim.x1 + 0.05 * span, v * u, 0])),
    // The height ticks start above 0: the corner's 0 is the along-belt axis's last tick.
    ...niceTicks(0, lim.z / u, 5)
      .filter((v) => v > 0)
      .map((v) => tick(v, [lim.x1 + 0.04 * span, lim.y, v * u])),
    { text: "▲ BELT TRAVEL", at: [arrowX(f), 0.75 * f.yl, 0], colour: themeColour("accent"), font: `700 ${small}` },
    ...f.sx.map((x, s): SceneLabel => ({
      text: `S${s + 1}`,
      at: [x, 0, f.h * 1.045],
      colour: sensorColor(s, theme),
      font: `700 13px ${LABEL_FAMILY}`,
    })),
    { text: `ACROSS BELT  X  (${unit})`, at: [(f.x0 + f.x1) / 2, -f.yl * 1.25, 0], colour: muted, font: small },
    { text: `ALONG BELT  Y  (${unit})`, at: [lim.x1 + 0.17 * span, 0, 0], colour: muted, font: small },
    // Beside the top of the height axis, above its highest tick, clear of the ticks whatever
    // the panel's shape.
    { text: `HEIGHT  Z  (${unit})`, at: [lim.x1 + 0.11 * span, lim.y, lim.z], colour: muted, font: small },
  ];
}

/**
 * The labels, kept at the same size on the screen. They mount one commit after the scene: a
 * label mounted while the canvas connects stays empty.
 */
function SceneLabels({ f, unit }: { f: Frame; unit: Unit }) {
  const theme = useApp((s) => s.resolvedTheme);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  if (!ready) return null;
  return labelsOf(f, unit, theme).map((l, i) => (
    <Html key={i} position={l.at} center zIndexRange={LABEL_Z} pointerEvents="none">
      <span style={{ font: l.font, color: l.colour, whiteSpace: "pre" }}>{l.text}</span>
    </Html>
  ));
}

/** The axis lines along the front, the right side and up the back right corner. */
function Axes({ f }: { f: Frame }) {
  const { x0, x1, y, z } = limits(f);
  const colour = themeColour("line");
  return (
    <group>
      <Line points={[[x0, -y, 0], [x1, -y, 0]]} color={colour} lineWidth={1} />
      <Line points={[[x1, -y, 0], [x1, y, 0]]} color={colour} lineWidth={1} />
      <Line points={[[x1, y, 0], [x1, y, z]]} color={colour} lineWidth={1} />
    </group>
  );
}

/** Paints a fresh frame when the theme changes: the scene draws only on demand. */
function ThemeRepaint({ theme }: { theme: string }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => invalidate(), [theme, invalidate]);
  return null;
}

/** The belt, its rails and the arrow of travel (its label is in `labelsOf`). */
function Belt({ f }: { f: Frame }) {
  const bx0 = f.x0 - f.pad * 0.55;
  const bx1 = f.x1 + f.pad * 0.55;
  const zb = -f.h * 0.004;
  const ax = arrowX(f);
  return (
    <group>
      <mesh position={[(bx0 + bx1) / 2, 0, zb]}>
        <planeGeometry args={[bx1 - bx0, 2 * f.yl]} />
        <meshBasicMaterial color={themeColour("line")} transparent opacity={0.55} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      {[bx0, bx1].map((x) => (
        <Line key={x} points={[[x, -f.yl, zb], [x, f.yl, zb]]} color={themeColour("muted")} lineWidth={2} />
      ))}
      <Line points={[[ax, -0.75 * f.yl, 0], [ax, 0.75 * f.yl, 0]]} color={themeColour("accent")} lineWidth={1.6} />
    </group>
  );
}

/** A sensor: its coverage pyramid (when shown) and its body (its name is in `labelsOf`). */
function Sensor({ f, s, coverage }: { f: Frame; s: number; coverage: boolean }) {
  const colour = sensorColor(s, useApp((st) => st.resolvedTheme));
  const x = f.sx[s];
  const { h, half } = f;
  const bs = Math.max(25, half * 0.08);
  const apex: [number, number, number] = [x, 0, h];
  const corners: [number, number, number][] = [
    [x - half, -half, 0],
    [x + half, -half, 0],
    [x + half, half, 0],
    [x - half, half, 0],
  ];
  const faces = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pts = [0, 1, 2, 3].flatMap((i) => [...apex, ...corners[i], ...corners[(i + 1) % 4]]);
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
    // The corners follow from x, h and half.
  }, [x, h, half]);
  useEffect(() => () => faces.dispose(), [faces]);
  return (
    <group>
      {coverage && (
        <>
          <mesh geometry={faces}>
            <meshBasicMaterial color={colour} transparent opacity={0.035} side={THREE.DoubleSide} depthWrite={false} />
          </mesh>
          {corners.map((c, i) => (
            <Line key={i} points={[apex, c]} color={colour} lineWidth={0.9} dashed dashSize={20} gapSize={14} transparent opacity={0.45} />
          ))}
          <Line points={[...corners, corners[0]]} color={colour} lineWidth={1.3} transparent opacity={0.75} />
        </>
      )}
      <mesh position={[x, 0, h]}>
        <planeGeometry args={[2 * bs, 2 * bs]} />
        <meshBasicMaterial color={colour} side={THREE.DoubleSide} />
      </mesh>
      <Line
        points={[[x - bs, -bs, h], [x + bs, -bs, h], [x + bs, bs, h], [x - bs, bs, h], [x - bs, -bs, h]]}
        color={themeColour("ink")}
        lineWidth={0.6}
      />
    </group>
  );
}

/** The default view: elevation 26°, azimuth −62°, the whole scene in sight. */
function defaultView(f: Frame): { position: THREE.Vector3; target: THREE.Vector3 } {
  const target = new THREE.Vector3((f.x0 + f.x1) / 2, 0, 0.4 * f.h);
  const xspan = f.x1 - f.x0 + 2 * f.pad;
  const radius = 0.5 * Math.hypot(xspan, 2 * f.yl, 1.1 * f.h);
  // The bounding sphere is generous: three quarters of its distance fills the view.
  const d = (0.75 * radius) / Math.sin(THREE.MathUtils.degToRad(FOV_DEG / 2));
  const e = THREE.MathUtils.degToRad(ELEV_DEG);
  const a = THREE.MathUtils.degToRad(AZIM_DEG);
  const dir = new THREE.Vector3(Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e));
  return { position: target.clone().addScaledVector(dir, d), target };
}

/**
 * SNAPSHOT's picture while the view is open: a fresh frame of the scene with the title, the
 * subtitle, the overlay and the labels drawn over it where the panel shows them.
 */
function Capture({ snap, f, unit }: { snap: Snapshot; f: Frame; unit: Unit }) {
  const get = useThree((s) => s.get);
  const latest = useRef({ snap, f, unit });
  latest.current = { snap, f, unit };
  useEffect(
    () =>
      registerView3DCapture(() => {
        const { gl, scene, camera, size } = get();
        gl.render(scene, camera);
        const src = gl.domElement;
        const out = document.createElement("canvas");
        out.width = src.width;
        out.height = src.height;
        const ctx = out.getContext("2d");
        if (!ctx) return null;
        const { snap: now, f: frame, unit: u } = latest.current;
        const anchor = new THREE.Vector3();
        const labels = labelsOf(frame, u, useApp.getState().resolvedTheme).flatMap((l) => {
          anchor.set(...l.at).project(camera);
          if (anchor.z > 1) return [];
          const x = ((anchor.x + 1) / 2) * size.width;
          const y = ((1 - anchor.y) / 2) * size.height;
          return [{ text: l.text, x, y, colour: l.colour, font: l.font }];
        });
        composeView3D(ctx, src, {
          width: src.width,
          height: src.height,
          dpr: src.width / size.width,
          background: themeColour("surface"),
          title: TITLE,
          subtitle: now.subtitle_3d,
          overlay: now.overlay,
          labels,
          colours: {
            ink: themeColour("ink"),
            muted: themeColour("muted"),
            raised: themeColour("chrome"),
            warn: themeColour("warn"),
          },
        });
        return out.toDataURL("image/png");
      }),
    [get],
  );
  return null;
}

/** Mouse orbiting, and the default view at start and on every RESET VIEW. */
function CameraRig({ f }: { f: Frame }) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  const reset = useApp((s) => s.resetViewRequested);
  const frame = useRef(f);
  frame.current = f;

  useEffect(() => {
    const { position, target } = defaultView(frame.current);
    camera.position.copy(position);
    controls.current?.target.copy(target);
    controls.current?.update();
    invalidate();
  }, [reset, camera, invalidate]);

  return <OrbitControls ref={controls} makeDefault enableDamping={false} />;
}

export default function View3D() {
  const snap = useApp((s) => s.snapshot);
  const settings = useApp((s) => s.settings);
  const range = useApp((s) => s.range);
  const coverage = useApp((s) => s.coverage);
  const mesh = useApp((s) => s.mesh);
  const theme = useApp((s) => s.resolvedTheme);
  const [webgl] = useState(hasWebGL2);
  const key = snap ? `${snap.n} ${snap.h_mm} ${snap.half_mm} ${snap.spacing_mm} ${snap.nx}` : "";
  // The scene's shape changes only with the geometry, not with every snapshot.
  const f = useMemo(() => (snap ? frameOf(snap) : null), [key]);
  // The theme's colours are read again when the theme changes.
  const background = useMemo(() => themeColour("surface"), [theme]);

  if (!webgl) {
    return (
      <div className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
        THE 3D VIEW NEEDS WEBGL 2
      </div>
    );
  }
  if (!snap || !f) {
    return (
      <div className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
        WAITING FOR DATA
      </div>
    );
  }
  const unit = (settings?.units ?? snap.unit) as Unit;

  return (
    // Its own stacking context keeps the labels under the dock's floating panels and sheets.
    <div className="relative isolate h-full min-h-0 overflow-hidden">
      <Canvas
        frameloop="demand"
        gl={{ preserveDrawingBuffer: true, antialias: true }}
        camera={{ fov: FOV_DEG, near: 10, far: 1e6 }}
        onCreated={({ gl }) => {
          gl.domElement.dataset.snapshot = "";
        }}
      >
        <color attach="background" args={[background]} />
        <ThemeRepaint theme={theme} />
        <Axes f={f} />
        <Belt f={f} />
        {f.sx.map((_, s) => (
          <Sensor key={s} f={f} s={s} coverage={coverage} />
        ))}
        <Surface snap={snap} palette={resolvePalette(snap.palette, theme === "dark")} lo={range[0]} hi={range[1]} mesh={mesh} />
        <SceneLabels f={f} unit={unit} />
        <CameraRig f={f} />
        <Capture snap={snap} f={f} unit={unit} />
      </Canvas>
      <div className="pointer-events-none absolute left-2 top-2 flex flex-col gap-1">
        <span className="text-sm font-bold text-ink">{TITLE}</span>
        <span className="whitespace-pre text-xs text-muted">{snap.subtitle_3d}</span>
      </div>
      {snap.overlay && (
        // Centred at 0.55 of the height from the bottom, as the viewer's box.
        <p className="pointer-events-none absolute left-1/2 top-[45%] -translate-x-1/2 -translate-y-1/2 whitespace-pre rounded-md border border-warn bg-raised p-3 text-center text-sm text-ink">
          {snap.overlay}
        </p>
      )}
    </div>
  );
}
