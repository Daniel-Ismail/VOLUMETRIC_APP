// 3D VIEW: the belt, the sensors with their coverage, and the height surface in the palette,
// shaded by its slope; the camera orbits with the mouse. The world is the viewer's: x across
// the belt, y along it, z up, in mm.

import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { Html, Line, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import type { Snapshot } from "../backend/types";
import { colorAt, type PaletteName } from "../lib/palette";
import { SIGNAL_COLOURS, themeColour } from "../lib/theme";
import type { Unit } from "../lib/units";
import { useApp } from "../state/store";
import { composeView3D, LABEL_FAMILY, registerView3DCapture } from "./capture";
import { sensorColor } from "./sensors";

// z is up in this world; the orbit controls take their up from the camera when they are made.
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

/** The camera's default view (degrees), as the viewer's. */
const ELEV_DEG = 26;
const AZIM_DEG = -62;
const FOV_DEG = 30;
/** The light the surface is shaded by, and its height component. */
const LIGHT = new THREE.Vector3(-0.45, -0.55, 0.7).normalize();
/** The wire mesh over the surface: the viewer's dark blue at 17 %. */
const WIRE_COLOUR = new THREE.Color().setRGB(0.04, 0.12, 0.2, THREE.SRGBColorSpace);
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

/** Every label of the scene: the travel arrow, each sensor's name and the axis names. */
function labelsOf(f: Frame, unit: Unit): SceneLabel[] {
  const small = `11px ${LABEL_FAMILY}`;
  const muted = themeColour("muted");
  const xl = f.x1 + f.pad;
  return [
    { text: "▲ BELT TRAVEL", at: [arrowX(f), 0.75 * f.yl, 0], colour: SIGNAL_COLOURS.accent, font: `700 ${small}` },
    ...f.sx.map((x, s): SceneLabel => ({
      text: `S${s + 1}`,
      at: [x, 0, f.h * 1.045],
      colour: sensorColor(s),
      font: `700 13px ${LABEL_FAMILY}`,
    })),
    { text: `ACROSS BELT  X  (${unit})`, at: [(f.x0 + f.x1) / 2, -f.yl * 1.25, 0], colour: muted, font: small },
    { text: `ALONG BELT  Y  (${unit})`, at: [xl * 1.08, 0, 0], colour: muted, font: small },
    { text: `HEIGHT  Z  (${unit})`, at: [xl, f.yl, 0.55 * f.h], colour: muted, font: small },
  ];
}

/**
 * The labels, kept at the same size on the screen. They mount one commit after the scene: a
 * label mounted while the canvas connects stays empty.
 */
function SceneLabels({ f, unit }: { f: Frame; unit: Unit }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  if (!ready) return null;
  return labelsOf(f, unit).map((l) => (
    <Html key={l.text} position={l.at} center zIndexRange={LABEL_Z} pointerEvents="none">
      <span style={{ font: l.font, color: l.colour, whiteSpace: "pre" }}>{l.text}</span>
    </Html>
  ));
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
      <Line points={[[ax, -0.75 * f.yl, 0], [ax, 0.75 * f.yl, 0]]} color={SIGNAL_COLOURS.accent} lineWidth={1.6} />
    </group>
  );
}

/** A sensor: its coverage pyramid (when shown) and its body (its name is in `labelsOf`). */
function Sensor({ f, s, coverage }: { f: Frame; s: number; coverage: boolean }) {
  const colour = sensorColor(s);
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

/**
 * The height surface: nx × ny vertices updated in place from the snapshot, coloured by the
 * palette over the applied range and shaded by the slope; cells a sensor does not see are
 * left out (their corners lie on the belt).
 */
function Surface({ snap, palette, lo, hi, mesh }: { snap: Snapshot; palette: PaletteName; lo: number; hi: number; mesh: boolean }) {
  const { nx, ny } = snap;
  const invalidate = useThree((s) => s.invalidate);
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(nx * ny * 3), 3));
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(nx * ny * 3), 3));
    return g;
  }, [nx, ny]);
  const seen = useRef<Uint8Array | null>(null);
  useEffect(() => () => geometry.dispose(), [geometry]);

  useEffect(() => {
    const { surface, xs, ys } = snap.arrays;
    if (!surface || surface.length < nx * ny) return;
    const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
    const col = geometry.getAttribute("color") as THREE.BufferAttribute;
    const p = pos.array as Float32Array;
    const covered = new Uint8Array(nx * ny);
    for (let r = 0; r < ny; r++) {
      for (let c = 0; c < nx; c++) {
        const i = r * nx + c;
        const v = surface[i];
        covered[i] = Number.isNaN(v) ? 0 : 1;
        p[3 * i] = xs[c];
        p[3 * i + 1] = ys[r];
        p[3 * i + 2] = covered[i] ? v : 0;
      }
    }
    pos.needsUpdate = true;

    // The triangles change only with the cells the sensors see.
    const before = seen.current;
    if (!before || before.length !== covered.length || before.some((v, i) => v !== covered[i])) {
      const index: number[] = [];
      for (let r = 0; r < ny - 1; r++) {
        for (let c = 0; c < nx - 1; c++) {
          const a = r * nx + c;
          const b = a + 1;
          const d = a + nx;
          const e = d + 1;
          if (covered[a] && covered[b] && covered[d] && covered[e]) index.push(a, b, e, a, e, d);
        }
      }
      geometry.setIndex(index);
      seen.current = covered;
    }
    geometry.computeVertexNormals();

    // Palette colour at the height, shaded by the slope towards the light as the viewer's.
    const nrm = geometry.getAttribute("normal") as THREE.BufferAttribute;
    const out = col.array as Float32Array;
    const span = Math.max(hi - lo, 1e-9);
    const tint = new THREE.Color();
    const normal = new THREE.Vector3();
    for (let i = 0; i < nx * ny; i++) {
      const [r, g, b] = colorAt(palette, (p[3 * i + 2] - lo) / span);
      normal.fromBufferAttribute(nrm, i);
      const shade = Math.min(1.04, Math.max(0.55, 0.55 + (0.45 * Math.abs(normal.dot(LIGHT))) / LIGHT.z));
      const k = shade / 255;
      tint.setRGB(Math.min(1, r * k), Math.min(1, g * k), Math.min(1, b * k), THREE.SRGBColorSpace);
      out[3 * i] = tint.r;
      out[3 * i + 1] = tint.g;
      out[3 * i + 2] = tint.b;
    }
    col.needsUpdate = true;
    geometry.computeBoundingSphere();
    invalidate();
  }, [snap, palette, lo, hi, geometry, nx, ny, invalidate]);

  return (
    <group>
      <mesh geometry={geometry}>
        <meshBasicMaterial vertexColors side={THREE.DoubleSide} />
      </mesh>
      {mesh && (
        <mesh geometry={geometry}>
          <meshBasicMaterial color={WIRE_COLOUR} wireframe transparent opacity={0.17} depthWrite={false} />
        </mesh>
      )}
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
        const labels = labelsOf(frame, u).flatMap((l) => {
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
          background: themeColour("panel"),
          title: TITLE,
          subtitle: now.subtitle_3d,
          overlay: now.overlay,
          labels,
          colours: {
            ink: themeColour("ink"),
            muted: themeColour("muted"),
            raised: themeColour("raised"),
            warn: SIGNAL_COLOURS.warn,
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
  const background = useMemo(() => themeColour("panel"), [theme]);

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
        <Belt f={f} />
        {f.sx.map((_, s) => (
          <Sensor key={s} f={f} s={s} coverage={coverage} />
        ))}
        <Surface snap={snap} palette={snap.palette} lo={range[0]} hi={range[1]} mesh={mesh} />
        <SceneLabels f={f} unit={unit} />
        <CameraRig f={f} />
        <Capture snap={snap} f={f} unit={unit} />
      </Canvas>
      <div className="pointer-events-none absolute left-2 top-2 flex flex-col gap-1">
        <span className="text-sm font-bold text-ink">{TITLE}</span>
        <span className="whitespace-pre text-xs text-muted">{snap.subtitle_3d}</span>
      </div>
      {snap.overlay && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
          <p className="whitespace-pre-line rounded-md border border-warn bg-raised p-3 text-center text-sm text-ink">
            {snap.overlay}
          </p>
        </div>
      )}
    </div>
  );
}
