// RAW DATA: the last lines from the serial port, and per sensor the newest distances or
// their mean over the last frames, in the display unit.

import { useId, useRef } from "react";
import type { Settings } from "../backend/types";
import { NumberField } from "../components/NumberField";
import { ulen, type Unit } from "../lib/units";
import { useSize } from "../lib/useSize";
import { useApp } from "../state/store";
import { sendSettings } from "./sendSettings";
import { SENSOR_FILL } from "./sensors";

type RawView = Settings["raw_view"];

/** The console before any line has arrived. */
const WAITING = "waiting for serial data…";
/** Frames averaged until the settings say otherwise, and the most allowed. */
const AVG_SAMPLES = 20;
const AVG_MAX = 1000;
const SAMPLES_FLASH = `samples: a whole number 1 .. ${AVG_MAX}`;
/** How long the SAMPLES message stays (ms), as the viewer's footer. */
const FLASH_MS = 5000;
/** The console fits this many characters across, as the viewer's. */
const CONSOLE_COLS = 50;
/** Monospace glyph width and line height per px of font size; the font size range (px). */
const GLYPH_W = 0.6;
const LINE_H = 1.3;
const FONT_MIN = 7;
const FONT_MAX = 13;
const FONT_UNSIZED = 11;

function subtitle(view: RawView, unit: string): string {
  return view === "avg"
    ? `mean of the last N frames per zone, 0 and > MAX HEIGHT left out (${unit})`
    : `newest frame from the serial port, unfiltered distances (${unit})`;
}

/**
 * One sensor's matrix as text lines: `res` rows of `res` distances (mm, row-major board order)
 * in the display unit, right-aligned to a common width and separated by one space. The raw
 * view shows "0" for a reading of 0 or less; the mean shows "—" where no reading was valid.
 */
export function matrixLines(values: Float32Array, res: number, unit: Unit, view: RawView): string[] {
  const valid = view === "avg" ? Number.isFinite : (v: number) => v > 0;
  const blank = view === "avg" ? "—" : "0";
  const cells = Array.from({ length: res * res }, (_, i) =>
    valid(values[i]) ? ulen(values[i], unit) : blank,
  );
  const width = Math.max(...cells.map((c) => c.length));
  const lines: string[] = [];
  for (let r = 0; r < res; r++) {
    const row: string[] = [];
    for (let c = 0; c < res; c++) row.push(cells[r * res + c].padStart(width));
    lines.push(row.join(" "));
  }
  return lines;
}

/** Monospace lines at the largest font size that fits the box. */
function FitLines({ lines, cols, className = "" }: { lines: string[]; cols?: number; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(box);
  const across = cols ?? Math.max(1, ...lines.map((l) => l.length));
  const fit = Math.min(w / (across * GLYPH_W), h / (Math.max(lines.length, 1) * LINE_H));
  const size = w > 0 && h > 0 ? Math.min(Math.max(fit, FONT_MIN), FONT_MAX) : FONT_UNSIZED;
  return (
    <div ref={box} className={`min-h-0 flex-1 overflow-hidden ${className}`}>
      <pre className="num m-0" style={{ fontSize: `${size}px`, lineHeight: LINE_H }}>
        {lines.join("\n")}
      </pre>
    </div>
  );
}

interface MatrixProps {
  /** 1-based sensor number. */
  k: number;
  view: RawView;
  /** The matrix lines; null when the sensor has sent nothing. */
  lines: string[] | null;
  /** The line under the matrix (the mean's frame count). */
  footer?: string;
}

/** One sensor's matrix under a band in its colour. */
function Matrix({ k, view, lines, footer }: MatrixProps) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-line bg-raised"
    >
      <h3
        id={titleId}
        className={`whitespace-pre px-2 py-1 text-xs font-bold tracking-wide text-white ${SENSOR_FILL[(k - 1) % SENSOR_FILL.length]}`}
      >
        {`S${k}  ${view === "avg" ? "AVG" : "RAW"}`}
      </h3>
      {lines === null ? (
        <p className="flex flex-1 items-center justify-center text-xs text-muted">no data</p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-1 p-2 text-center text-ink">
          <FitLines lines={lines} className="flex justify-center" />
          {footer && <p className="num text-xs text-muted">{footer}</p>}
        </div>
      )}
    </section>
  );
}

export function RawData() {
  const snap = useApp((s) => s.snapshot);
  const settings = useApp((s) => s.settings);
  if (!snap) {
    return (
      <div className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
        WAITING FOR DATA
      </div>
    );
  }

  const unit = (settings?.units ?? snap.unit) as Unit;
  const view: RawView = settings?.raw_view ?? "raw";
  const avgN = settings?.avg_samples ?? AVG_SAMPLES;
  const avg = view === "avg";
  const rr = snap.res * snap.res;
  const values = avg ? snap.arrays.avg : snap.arrays.raw;
  const consoleLines = snap.raw_lines.length ? snap.raw_lines : [WAITING];

  function commitSamples(v: number | null) {
    const n = v === null ? Number.NaN : Math.trunc(v);
    if (!(n >= 1 && n <= AVG_MAX)) return false;
    if (n === avgN) return;
    return sendSettings({ avg_samples: n });
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <p className="whitespace-pre-wrap text-xs text-muted">{subtitle(view, unit)}</p>
        {settings && (
          <div className="flex items-end gap-2">
            <button
              type="button"
              aria-pressed={avg}
              onClick={() => sendSettings({ raw_view: avg ? "raw" : "avg" })}
              className={`inline-flex min-h-8 items-center justify-center whitespace-pre rounded-sm border px-3 text-xs font-semibold tracking-wide transition-colors duration-150 ease-[cubic-bezier(.2,.8,.2,1)] ${
                avg ? "border-accent/40 bg-accent/15 text-accent" : "border-line bg-panel text-ink hover:bg-hover"
              }`}
            >
              {avg ? "VIEW:  AVG" : "VIEW:  RAW"}
            </button>
            <NumberField
              label="SAMPLES"
              value={avgN}
              onCommit={commitSamples}
              onRefuse={() => useApp.getState().pushToast(SAMPLES_FLASH, "warn", FLASH_MS)}
              className={`w-20 ${avg ? "" : "opacity-50"}`}
            />
          </div>
        )}
      </div>

      <div
        className="grid min-h-0 flex-1 gap-2"
        style={{ gridTemplateColumns: `minmax(0, 1.2fr) repeat(${snap.n}, minmax(0, 1fr))` }}
      >
        <section aria-label="serial console" className="flex min-h-0 min-w-0 flex-col rounded-md border border-line bg-console p-2 text-console-ink">
          <FitLines lines={consoleLines} cols={CONSOLE_COLS} className="flex items-end" />
        </section>
        {snap.sensors.map((sensor, s) => {
          const own = values?.subarray(s * rr, (s + 1) * rr) as Float32Array | undefined;
          const lines = sensor.age_s === null || !own ? null : matrixLines(own, snap.res, unit, view);
          return (
            <Matrix
              key={s}
              k={s + 1}
              view={view}
              lines={lines}
              footer={avg ? `average of ${snap.avg_used[s] ?? 0}/${avgN} frames` : undefined}
            />
          );
        })}
      </div>
    </div>
  );
}
