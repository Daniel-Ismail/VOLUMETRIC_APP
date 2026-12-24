// One sensor's tare: a band in its colour with the title, then a cell per zone in view order,
// tinted by how far it lies from the sensor's median; or a message where there is nothing to
// show. Every cell can be clicked to pick that zone for editing.

import { ulen, type Unit } from "../../lib/units";
import { SENSOR_FILL } from "../sensors";
import { tintColour, tintOf } from "./tints";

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
  onPick(zone: number): void;
}

export function TareGrid({ k, title, right, res, values, message, selected, unit, panel, onPick }: TareGridProps) {
  const tints = values ? tintOf(values) : null;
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
                className={`num min-h-0 min-w-0 overflow-hidden text-xs ${
                  values === null ? "" : set ? "text-ink" : "bg-line/50 text-muted"
                } ${z === selected ? "outline-3 -outline-offset-3 outline-accent" : ""}`}
              >
                {values === null ? "" : set ? ulen(v, unit) : "—"}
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
