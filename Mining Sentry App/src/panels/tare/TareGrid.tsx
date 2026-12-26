// One sensor's tare: a band in its colour with the title, then a cell per zone in view order,
// tinted by how far it lies from the sensor's median; or a message where there is nothing to
// show. Every cell can be clicked to pick that zone for editing.

import { ulen, type Unit } from "../../lib/units";
import { SENSOR_FILL } from "../sensors";
import { cellText, type CellText } from "./cellText";
import { tintColour, tintOf } from "./tints";

const FACES: Record<CellText, string> = {
  mono: "num",
  sans: "font-sans tabular-nums",
  tight: "font-sans tabular-nums tracking-[-0.1em]",
};

export interface TareGridProps {
  /** 1-based sensor number. */
  k: number;
  title: string;
  right: string;
  res: number;
  /** The res² distances (mm) to show, NaN where not set; null shows `message`. */
  values: Float32Array | null;
  message: string;
  /** The picked zone of this sensor, or null. */
  selected: number | null;
  unit: Unit;
  /** The panel colour the tints are blended over ("#rrggbb"). */
  panel: string;
  /** The width of a cell (px), where it may be too narrow for its text. */
  cellWidth?: number;
  onPick(zone: number): void;
}

export function TareGrid({ k, title, right, res, values, message, selected, unit, panel, cellWidth = Infinity, onPick }: TareGridProps) {
  const tints = values ? tintOf(values) : null;
  const texts = Array.from(values ?? [], (v) => (Number.isFinite(v) ? ulen(v, unit) : "—"));
  const face = FACES[cellText(Math.max(0, ...texts.map((t) => t.length)), cellWidth)];
  return (
    <section
      aria-label={`S${k} tare`}
      className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-line bg-panel"
    >
      <header
        className={`flex items-center justify-between gap-2 overflow-hidden whitespace-pre px-2 py-1 text-xs font-bold tracking-wide text-surface ${SENSOR_FILL[(k - 1) % SENSOR_FILL.length]}`}
      >
        <h3 className="shrink-0">{title}</h3>
        <span className="num min-w-0 truncate">{right}</span>
      </header>
      <div className="relative min-h-0 flex-1">
        <div
          className="grid h-full gap-px p-px"
          style={{ gridTemplateColumns: `repeat(${res}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${res}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: res * res }, (_, z) => {
            const v = values?.[z] ?? Number.NaN;
            const t = tints?.[z] ?? Number.NaN;
            const set = Number.isFinite(v) && Number.isFinite(t);
            return (
              <button
                key={z}
                type="button"
                aria-label={`S${k} R${Math.floor(z / res) + 1} C${(z % res) + 1}`}
                aria-pressed={z === selected}
                onClick={() => onPick(z)}
                style={set ? { backgroundColor: tintColour(t, panel) } : undefined}
                className={`${face} min-h-0 min-w-0 overflow-hidden text-xs ${
                  values === null ? "" : set ? "text-ink" : "bg-line/50 text-muted"
                } ${z === selected ? "outline-3 -outline-offset-3 outline-accent" : ""}`}
              >
                {values === null ? "" : set ? texts[z] : "—"}
              </button>
            );
          })}
        </div>
        {values === null && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center whitespace-pre-line p-2 text-center text-xs text-muted">
            {message}
          </p>
        )}
      </div>
    </section>
  );
}
