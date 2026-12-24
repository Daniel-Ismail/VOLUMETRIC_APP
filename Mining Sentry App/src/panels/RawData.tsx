// RAW DATA: the last lines from the serial port, and per sensor the newest distances or
// their mean over the last frames, in the display unit.

import { useId } from "react";
import type { Settings } from "../backend/types";
import { FitLines, fitMinimum } from "../components/FitLines";
import { NumberField } from "../components/NumberField";
import { ulen, type Unit } from "../lib/units";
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
/** Around the lines of a card: padding 8 + border 1 on each side (px). */
const CARD_CHROME = 18;
/** A matrix card's band (px) and the average line under its matrix with its gap (px). */
const BAND_PX = 24;
const AVG_LINE_PX = 20;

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
        className={`whitespace-pre px-2 py-1 text-xs font-bold tracking-wide text-surface ${SENSOR_FILL[(k - 1) % SENSOR_FILL.length]}`}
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

  // The console and the matrices never get less room than their lines need at the smallest
  // size: a narrow or low panel scrolls instead of cutting them.
  const sample = matrixLines((values as Float32Array | undefined) ?? new Float32Array(rr), snap.res, unit, view);
  const cols = Math.max(...sample.map((l) => l.length));
  const lines = fitMinimum(cols, snap.res);
  const consoleW = fitMinimum(CONSOLE_COLS, 1).w + CARD_CHROME;
  const matrix = { w: lines.w + CARD_CHROME, h: BAND_PX + lines.h + CARD_CHROME + (avg ? AVG_LINE_PX : 0) };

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
                avg ? "border-accent/40 bg-accent-soft text-accent" : "border-line bg-panel text-ink hover:bg-hover"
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
        style={{
          gridTemplateColumns: `minmax(${consoleW}px, 1.2fr) repeat(${snap.n}, minmax(${matrix.w}px, 1fr))`,
          gridTemplateRows: `minmax(${matrix.h}px, 1fr)`,
        }}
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
