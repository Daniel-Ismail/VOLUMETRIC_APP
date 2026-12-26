// One sensor's zones as a heat map: a blocked zone in the warning colour with a dark outline, a
// removed one hatched. Distances are written in their cells; the zone under the mouse is named with its value.

import { useEffect, useRef, useState } from "react";
import { cellInk } from "../../lib/contrast";
import type { PaletteName } from "../../lib/palette";
import { themeColour, TOKENS } from "../../lib/theme";
import type { Unit } from "../../lib/units";
import { useApp } from "../../state/store";
import { zoneAt, zoneFill, zoneText, zoneTitle } from "./zones";

/** Half the gap between two zones, and the distance of the hatch lines (px). */
const INSET = 0.5;
const HATCH = 5;
/** The room a character of a cell's text needs, with its share of the margin (px). */
const CHAR = 6;

export interface ZoneMapProps {
  /** Its accessible name: "S1 zones". */
  label: string;
  /** The res² values (mm), row by row from the top; NaN where there is none. */
  values: Float32Array;
  res: number;
  /** The ends of the colour range (mm). */
  lo: number;
  hi: number;
  palette: PaletteName;
  /** Per zone: not 0 where the filter removed it, and where it is blocked. */
  removed?: Uint8Array;
  blocked?: Uint8Array;
  unit: Unit;
  /** The values are distances from the sensor: 0 or less is no reading and reads "0". Each is written in its cell. */
  raw?: boolean;
  /** Its width and height (px). */
  size?: number;
}

function count(flags: Uint8Array | undefined): number {
  return flags ? flags.reduce((n, f) => n + (f ? 1 : 0), 0) : 0;
}

function draw(ctx: CanvasRenderingContext2D, size: number, p: ZoneMapProps) {
  const cell = size / p.res;
  const side = cell - 2 * INSET;
  const ink = themeColour("ink");
  const warn = themeColour("warn");
  const empty = themeColour("line-soft");
  ctx.clearRect(0, 0, size, size);
  for (let z = 0; z < p.res * p.res; z++) {
    const x = (z % p.res) * cell + INSET;
    const y = Math.floor(z / p.res) * cell + INSET;
    const blocked = Boolean(p.blocked?.[z]);
    ctx.fillStyle = blocked ? warn : (zoneFill(p.values[z], p.lo, p.hi, p.palette) ?? empty);
    ctx.fillRect(x, y, side, side);
    if (blocked) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 0.75, y + 0.75, side - 1.5, side - 1.5);
    } else if (p.removed?.[z]) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, side, side);
      ctx.clip();
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let d = HATCH; d < 2 * side; d += HATCH) {
        ctx.moveTo(x + d, y);
        ctx.lineTo(x + d - side, y + side);
      }
      ctx.stroke();
      ctx.restore();
    }
  }
}

export function ZoneMap({ size = 160, ...p }: ZoneMapProps) {
  const { label, values, res, lo, hi, palette, removed, blocked, unit, raw } = p;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  // The colours are read from the document: a new theme is drawn afresh.
  const theme = useApp((s) => s.resolvedTheme);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const px = Math.round(size * dpr);
    if (el.width !== px || el.height !== px) el.width = el.height = px;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw(ctx, size, p);
  }, [values, res, lo, hi, palette, removed, blocked, size, theme]);

  const nBlocked = count(blocked);
  const nRemoved = count(removed);
  let title = `${label} · ${res * res} values`;
  if (nBlocked) title += ` · ${nBlocked} blocked`;
  if (nRemoved) title += ` · ${nRemoved} removed`;
  if (hover !== null && hover < res * res) {
    const v = values[hover];
    title += `\n${zoneTitle(hover, raw && v < 0 ? 0 : v, res, unit)}`;
  }
  const map = (
    <canvas
      ref={canvas}
      role="img"
      aria-label={label}
      title={title}
      onMouseMove={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        setHover(zoneAt(e.clientX - box.left, e.clientY - box.top, box.width, res));
      }}
      onMouseLeave={() => setHover(null)}
      style={{ width: size, height: size }}
      className="shrink-0"
    />
  );
  if (!raw) return map;

  const texts = Array.from({ length: res * res }, (_, z) => zoneText(values[z], unit));
  // Texts too wide for their cells have their characters closer together.
  const tight = texts.some((t) => t.length * CHAR > size / res);
  const tokens = TOKENS[theme];
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      {map}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 grid font-sans text-xs font-semibold tabular-nums ${tight ? "tracking-[-0.1em]" : ""}`}
        style={{ gridTemplateColumns: `repeat(${res}, 1fr)`, gridTemplateRows: `repeat(${res}, 1fr)` }}
      >
        {texts.map((text, z) => {
          const cell = blocked?.[z] ? tokens.warn : (zoneFill(values[z], lo, hi, palette) ?? tokens["line-soft"]);
          return (
            <span
              key={z}
              data-testid={`zone-${Math.floor(z / res)}-${z % res}`}
              style={{ color: cellInk(cell) }}
              className="flex min-w-0 items-center justify-center leading-none"
            >
              {text}
            </span>
          );
        })}
      </div>
    </div>
  );
}
