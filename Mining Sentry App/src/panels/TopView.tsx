// The top view: the height map looking down, with the sensor footprints, the blocked zones and
// the load centre; its colour bar; and the controls of its colour range.

import { useEffect, useRef } from "react";
import type { Settings, Snapshot } from "../backend/types";
import { Chip } from "../components/Chip";
import { NumberField } from "../components/NumberField";
import { Toggle } from "../components/Toggle";
import { chartFont } from "../lib/chartAxes";
import { g6 } from "../lib/format";
import { BLOCKED_COLOUR, colorAt, paletteStops, resolvePalette, type PaletteName } from "../lib/palette";
import { themeColour } from "../lib/theme";
import { niceTicks } from "../lib/ticks";
import { fmtIn, fromDisplayLength, ulen, UNITS, type Unit } from "../lib/units";
import { useSize } from "../lib/useSize";
import { useApp, type ResolvedTheme } from "../state/store";
import { sendSettings } from "./sendSettings";
import { sensorColor } from "./sensors";

/** How long the message about a bad range stays (ms), as the viewer's footer. */
const FLASH_MS = 5000;
const RANGE_MESSAGE = "colour range: TO must be above FROM";
/** Room for the tick labels around the map (px). */
const MARGIN = { left: 56, right: 16, top: 8, bottom: 20 };

/** From this height of the map on (px) its upright axis is named. */
const AXIS_NAME_FROM_PX = 80;
/** From this height of the map on (px) the sensors' centres are clear of the names and are marked. */
const CENTRES_FROM_PX = 32;

/** The palette in 256 steps as CSS colours, as the viewer's colour maps have them. */
function lut(palette: PaletteName): string[] {
  return Array.from({ length: 256 }, (_, i) => {
    const [r, g, b] = colorAt(palette, i / 255);
    return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
  });
}

/**
 * Draws the top view of `snap` on `ctx`, filling the canvas: one rectangle per covered mesh
 * cell in `palette` over the colour range `lo`..`hi` (mm), the footprint of each sensor
 * dashed in its colour, the blocked zones outlined and the load centre marked. Ticks and
 * the axis name are in `unit`; the sensors take their colours of `theme`.
 */
export function drawTopView(
  ctx: CanvasRenderingContext2D,
  snap: Snapshot,
  palette: PaletteName,
  lo: number,
  hi: number,
  unit: Unit,
  theme: ResolvedTheme,
): void {
  const canvas = ctx.canvas;
  const w = canvas.clientWidth || canvas.width;
  const h = canvas.clientHeight || canvas.height;
  ctx.clearRect(0, 0, w, h);
  const { nx, ny, n, res, half_mm: half, spacing_mm: spacing } = snap;
  const xs = snap.arrays.xs;
  const surface = snap.arrays.surface;
  if (!xs || !surface || nx < 2 || ny < 1 || surface.length < nx * ny) return;

  // The map's limits (mm), stretched over the canvas as the viewer's axes are.
  const x0 = xs[0];
  const x1 = xs[nx - 1];
  const pad = 0.18 * (x1 - x0);
  const vx0 = x0 - 0.15 * pad;
  const vx1 = x1 + 0.15 * pad;
  const vy0 = -1.05 * half;
  const vy1 = 1.05 * half;
  const pw = w - MARGIN.left - MARGIN.right;
  const ph = h - MARGIN.top - MARGIN.bottom;
  if (pw <= 0 || ph <= 0) return;
  const kx = pw / (vx1 - vx0);
  const ky = ph / (vy1 - vy0);
  const px = (x: number) => MARGIN.left + (x - vx0) * kx;
  const py = (y: number) => MARGIN.top + (vy1 - y) * ky;

  // Grid and tick labels on round numbers of the display unit.
  const f = UNITS[unit].f;
  const xt = niceTicks(vx0 / f, vx1 / f, 6);
  const yt = niceTicks(vy0 / f, vy1 / f, Math.max(2, Math.min(6, Math.floor(ph / 24))));
  ctx.strokeStyle = themeColour("line");
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.beginPath();
  for (const t of xt) {
    ctx.moveTo(px(t * f), py(vy0));
    ctx.lineTo(px(t * f), py(vy1));
  }
  for (const t of yt) {
    ctx.moveTo(px(vx0), py(t * f));
    ctx.lineTo(px(vx1), py(t * f));
  }
  ctx.stroke();
  ctx.fillStyle = themeColour("muted");
  ctx.font = chartFont(11);
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (const t of xt) ctx.fillText(g6(t), px(t * f), py(vy0) + 4);
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (const t of yt) ctx.fillText(g6(t), px(vx0) - 4, py(t * f));
  // A low map has no room for the name of its upright axis.
  if (ph >= AXIS_NAME_FROM_PX) {
    ctx.save();
    ctx.translate(MARGIN.left - 44, MARGIN.top + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.fillText(`Y along (${unit})`, 0, 0);
    ctx.restore();
  }

  // The height map: one rectangle per covered cell; uncovered cells stay clear.
  const colours = lut(palette);
  const span = Math.max(hi - lo, 1e-9);
  const cw = (x1 - x0) / nx;
  const ch = (2 * half) / ny;
  for (let r = 0; r < ny; r++) {
    for (let c = 0; c < nx; c++) {
      const v = surface[r * nx + c];
      if (Number.isNaN(v)) continue;
      const i = Math.min(255, Math.max(0, Math.floor(((v - lo) / span) * 256)));
      ctx.fillStyle = colours[i];
      // Half a pixel of overlap hides the seams between cells.
      ctx.fillRect(px(x0 + c * cw), py(-half + (r + 1) * ch), cw * kx + 0.5, ch * ky + 0.5);
    }
  }

  // Each sensor's footprint, centre and name.
  const centre = (s: number) => (s - (n - 1) / 2) * spacing;
  ctx.font = chartFont(11, true);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  for (let s = 0; s < n; s++) {
    const sx = centre(s);
    const colour = sensorColor(s, theme);
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.1;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(px(sx - half), py(half), 2 * half * kx, 2 * half * ky);
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    if (ph >= CENTRES_FROM_PX) {
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(px(sx) - 4, py(0));
      ctx.lineTo(px(sx) + 4, py(0));
      ctx.moveTo(px(sx), py(0) - 4);
      ctx.lineTo(px(sx), py(0) + 4);
      ctx.stroke();
    }
    // The name has an outline: the load under it takes every colour of the palette.
    ctx.strokeStyle = themeColour("surface");
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.strokeText(`S${s + 1}`, px(sx - half + 8), py(half - 8));
    ctx.fillStyle = colour;
    ctx.fillText(`S${s + 1}`, px(sx - half + 8), py(half - 8));
  }

  // Zones blocked for BLOCKED_S or longer.
  const blocked = snap.arrays.blocked;
  const zone = (2 * half) / res;
  if (blocked && blocked.length >= n * res * res) {
    ctx.strokeStyle = BLOCKED_COLOUR;
    ctx.lineWidth = 1.6;
    for (let s = 0; s < n; s++) {
      for (let i = 0; i < res; i++) {
        for (let j = 0; j < res; j++) {
          if (!blocked[s * res * res + i * res + j]) continue;
          const zx = centre(s) - half + j * zone;
          const zy = -half + i * zone;
          ctx.strokeRect(px(zx), py(zy + zone), zone * kx, zone * ky);
        }
      }
    }
  }

  // The load centre across the belt, in the colour of its tracking state.
  const { offset_mm: offset, ref_mm: ref, state } = snap.track;
  if (offset !== null) {
    const bad = state === "wander" || state === "wobble";
    ctx.fillStyle = bad ? themeColour("bad") : themeColour("ink");
    ctx.fillRect(px(offset + ref) - 1, py(vy1), 2, ph);
  }
}

/** The palette in force, the applied range (mm) and the display unit, one for map, bar, fields and the peak. */
export function useHeightScale() {
  const setting = useApp((s) => s.snapshot?.palette ?? s.settings?.palette ?? "AUTO");
  const theme = useApp((s) => s.resolvedTheme);
  const range = useApp((s) => s.range);
  const unit = useApp((s) => (s.settings?.units ?? s.snapshot?.unit ?? "mm") as Unit);
  return { palette: resolvePalette(setting, theme === "dark"), theme, range, unit };
}

/** Where the colour bar has its ticks, as shares of its length. */
const BAR_TICKS = [0, 0.25, 0.5, 0.75, 1];

/** The heights at the colour bar's ticks between `lo_mm` and `hi_mm`, in the display unit. */
export function colourBarTicks(lo_mm: number, hi_mm: number, unit: Unit): string[] {
  return BAR_TICKS.map((t) => ulen(lo_mm + t * (hi_mm - lo_mm), unit));
}

/** A tick's label stands centred under its place; the first and the last stay within the bar. */
function tickShift(share: number): string {
  if (share === 0) return "";
  return share === 1 ? "-translate-x-full" : "-translate-x-1/2";
}

/** The colour bar: the palette over the applied range with its ticks, and AUTO while the range is automatic. */
export function ColourBar() {
  const { palette, range: [lo, hi], unit } = useHeightScale();
  const auto = useApp((s) => s.settings?.range_auto ?? s.snapshot?.range.auto ?? false);
  const stops = paletteStops(palette).map(([t, c]) => `${c} ${t * 100}%`).join(", ");
  return (
    <div role="group" aria-label={`object height (${unit})`} className="flex shrink-0 items-end gap-1 text-xs leading-4 text-muted">
      <div className="min-w-0 flex-1">
        <div className="h-2 rounded-sm" style={{ background: `linear-gradient(to right, ${stops})` }} />
        <div className="num relative h-4">
          {colourBarTicks(lo, hi, unit).map((text, i) => (
            <span key={i} className={`absolute ${tickShift(BAR_TICKS[i])}`} style={{ left: `${BAR_TICKS[i] * 100}%` }}>
              {text}
            </span>
          ))}
        </div>
      </div>
      <span>{unit}</span>
      {auto && <Chip text="AUTO" tone="accent" title="the range follows the load" />}
    </div>
  );
}

/** The height map, filling the room it is given. */
export function TopViewMap() {
  const snap = useApp((s) => s.snapshot);
  const { palette, theme, range, unit } = useHeightScale();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useSize(box);

  useEffect(() => {
    const el = canvas.current;
    if (!el || !snap || size.w === 0 || size.h === 0) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(size.w * dpr);
    const h = Math.round(size.h * dpr);
    if (el.width !== w || el.height !== h) {
      el.width = w;
      el.height = h;
    }
    const ctx = el.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawTopView(ctx, snap, palette, range[0], range[1], unit, theme);
  }, [snap, palette, range, size, theme, unit]);

  return (
    <div ref={box} className="relative min-h-0 flex-1">
      {snap ? (
        <canvas ref={canvas} aria-label="height map" className="absolute inset-0 h-full w-full" />
      ) : (
        <div className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
          WAITING FOR DATA
        </div>
      )}
    </div>
  );
}

/** The colour range: its ends, and AUTO, which takes the top from the data. */
export function RangeControls({ autoPending, onAuto, inline = false }: {
  /** AUTO takes no second click until the settings are back. */
  autoPending: boolean;
  /** AUTO was switched: the settings change to send. */
  onAuto(patch: Partial<Settings>): void;
  /** On one line with other controls, under the colour bar: no heading, and the names are not shown. */
  inline?: boolean;
}) {
  const settings = useApp((s) => s.settings);
  const { range: [lo, hi], unit } = useHeightScale();
  if (!settings) return null;

  /** The viewer's rule for a typed range: TO above FROM + 1, else a message and no change. */
  function refused(from: number, to: number): boolean {
    if (to > from + 1) return false;
    useApp.getState().pushToast(RANGE_MESSAGE, "warn", FLASH_MS);
    return true;
  }

  function commitFrom(v: number | null, waiting: boolean) {
    if (v === null) return false;
    const mm = Math.round(fromDisplayLength(v, unit) * 1000) / 1000;
    if (refused(mm, hi) || (mm === lo && !waiting)) return false;
    return sendSettings({ range: [mm, settings!.range[1]] });
  }

  function commitTo(v: number | null, waiting: boolean) {
    if (v === null) return false;
    const mm = Math.round(fromDisplayLength(v, unit) * 1000) / 1000;
    if (refused(lo, mm) || (mm === hi && !waiting)) return false;
    // A typed top is a range of its own: AUTO goes off.
    return sendSettings({ range: [settings!.range[0], mm], range_auto: false });
  }

  const maxMm = 10 * settings.belt_height;
  const f = UNITS[unit].f;
  const named = (name: string) =>
    inline
      ? { "aria-label": name, title: `Colour range, ${name.toLowerCase()} (${unit})`, className: "w-14 [&_input]:px-1" }
      : { label: name, className: "w-16" };
  return (
    <div className="flex flex-col gap-1">
      {!inline && (
        <span className="text-xs font-semibold tracking-wide text-muted">{`Colour range (${unit})`}</span>
      )}
      <div className={inline ? "flex items-center gap-1" : "flex items-end gap-2"}>
        <NumberField
          {...named("From")}
          value={lo}
          format={(mm) => fmtIn(mm, unit)}
          min={0}
          max={maxMm / f}
          onCommit={commitFrom}
        />
        {inline && <span aria-hidden="true" className="text-xs text-muted">–</span>}
        <NumberField
          {...named("To")}
          value={hi}
          format={(mm) => fmtIn(mm, unit)}
          min={1 / f}
          max={maxMm / f}
          onCommit={commitTo}
        />
        <Toggle
          label="Auto"
          on={settings.range_auto}
          disabled={autoPending}
          className={inline ? "ml-0.5 px-2!" : ""}
          // Turning AUTO off keeps the top it had chosen.
          onChange={(on) => onAuto(on ? { range_auto: true } : { range_auto: false, range: [settings.range[0], hi] })}
        />
      </div>
    </div>
  );
}
