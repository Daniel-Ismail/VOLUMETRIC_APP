// TARE: the test that measures the empty belt, the editor of one zone's tare, the terminal of
// the tare and one grid per sensor with the tare in force (or the running means of a test).

import { useEffect, useMemo, useRef, useState } from "react";
import { backend } from "../backend";
import type { Settings, Snapshot } from "../backend/types";
import { Button } from "../components/Button";
import { FitLines } from "../components/FitLines";
import { FIELD_CLASS, NumberField, parseNumber } from "../components/NumberField";
import { Toggle } from "../components/Toggle";
import { g6 } from "../lib/format";
import { themeColour } from "../lib/theme";
import { fmtIn, fromDisplayLength, type Unit } from "../lib/units";
import { useApp } from "../state/store";
import { sendSettings } from "./sendSettings";
import { TareGrid } from "./tare/TareGrid";

export { tintOf } from "./tare/tints";

const SUBTITLE = "average distance to the EMPTY belt, per zone  ·  height = tare − distance";
/** The board sends about this many frames a second: SECONDS ↔ FRAMES converts with it. */
const FRAMES_PER_S = 15;
/** Longest test in each mode. */
const MAX_SECONDS = 600;
const MAX_FRAMES = 10000;
/** A zone's tare lies within these distances (mm). */
const ZONE_MIN_MM = 10;
const ZONE_MAX_MM = 10000;
/** The terminal shows this many lines, plus the progress bar during a test. */
const LOG_LINES = 10;
/** The terminal fits this many characters across, as the viewer's. */
const LOG_COLS = 60;
/** What the engine shows while the tare log is empty. */
const HELP = [
  "Belt EMPTY -> set the time -> START TARE.",
  "Every zone's distance is averaged and saved;",
  "height = tare - distance from then on.",
];
const ERROR_MS = 6000;

type DurationMode = Settings["tare_duration"][1];

/** A zone picked for editing: sensor (0-based), zone (row-major in view order) and resolution. */
interface Pick {
  sensor: number;
  zone: number;
  res: number;
}

/** A line for the terminal that the published log does not carry yet. */
export interface Pending {
  /** The line as shown, stamped with the time. */
  line: string;
  /** The text the engine logs for it. */
  text: string;
  /** The last published line when it came: once the log moves on, the log has it. */
  after: string | undefined;
}

/** The duration in the other mode: frames at 15 a second, or seconds to a tenth. */
function convertDuration(value: number, mode: DurationMode): [number, DurationMode] {
  return mode === "s"
    ? [Math.max(1, Math.round(value * FRAMES_PER_S)), "f"]
    : [Math.max(0.5, Math.round((value / FRAMES_PER_S) * 10) / 10), "s"];
}

/** The published log without the progress bar a running test adds at its end. */
function logLines(snap: Snapshot): string[] {
  const lines = [...snap.tare.log];
  if (snap.tare.test) lines.pop();
  return lines;
}

/**
 * The terminal: the published log, a pending line the log does not carry yet (in place of the
 * help), the last ten of those, then the progress bar while a test runs.
 */
export function terminalLines(snap: Snapshot, pending: Pending | null): string[] {
  let lines = logLines(snap);
  const last = lines.at(-1);
  if (pending && last === pending.after && !last?.endsWith(`  ${pending.text}`)) {
    if (lines.length === HELP.length && lines.every((l, i) => l === HELP[i])) lines = [];
    lines.push(pending.line);
  }
  lines.splice(0, Math.max(0, lines.length - LOG_LINES));
  if (snap.tare.test) lines.push(snap.tare.log[snap.tare.log.length - 1]);
  return lines;
}

/** The local time as the engine stamps its log lines. */
function stamp(): string {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((x) => String(x).padStart(2, "0")).join(":");
}

export function Tare() {
  const snap = useApp((s) => s.snapshot);
  const settings = useApp((s) => s.settings);
  const theme = useApp((s) => s.resolvedTheme);
  const panel = useMemo(() => themeColour("surface"), [theme]);
  const [pick, setPick] = useState<Pick | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  /** A tare command is on its way: its buttons take no second click until it is answered. */
  const [busy, setBusy] = useState(false);
  /** The same, read at once: ENTER and leaving the zone box can come before a re-render. */
  const pendingCommand = useRef(false);
  /** A SECONDS / FRAMES change is on its way: the next click converts from the record that comes back. */
  const [modeBusy, setModeBusy] = useState(false);
  /** A duration typed and taken but not yet back from the engine: START TARE uses it. */
  const typedDuration = useRef<number | null>(null);
  const [zoneText, setZoneText] = useState("");

  const res = snap?.res ?? 0;
  const rr = res * res;
  const sel = pick && pick.res === res && pick.sensor < (snap?.n ?? 0) ? pick : null;
  const unit = (settings?.units ?? snap?.unit ?? "mm") as Unit;
  const tareDist = snap?.arrays.tare_dist as Float32Array | undefined;
  const current = sel && snap?.tare.exists && tareDist ? tareDist[sel.sensor * rr + sel.zone] : Number.NaN;
  const currentText = Number.isFinite(current) ? fmtIn(current, unit) : "";
  const latestZoneText = useRef(currentText);
  latestZoneText.current = currentText;
  const duration = settings?.tare_duration[0];

  useEffect(() => setZoneText(currentText), [currentText, sel?.sensor, sel?.zone]);
  useEffect(() => {
    typedDuration.current = null;
  }, [duration]);

  if (!snap) {
    return (
      <div className="flex h-full items-center justify-center text-xs font-semibold tracking-wide text-muted">
        WAITING FOR DATA
      </div>
    );
  }
  const running = snap.tare.test !== null;
  const lines = terminalLines(snap, pending);

  /** Shows `text` in the terminal until the published log moves on. */
  function show(text: string) {
    setPending({ line: `${stamp()}  ${text}`, text, after: logLines(useApp.getState().snapshot ?? snap!).at(-1) });
  }

  /** Runs a tare command; its reply goes to the terminal, a failure is toasted. */
  async function command(cmd: string, args?: Record<string, unknown>) {
    pendingCommand.current = true;
    setBusy(true);
    try {
      const b = backend();
      const reply = await (args === undefined ? b.invoke<string>(cmd) : b.invoke<string>(cmd, args));
      if (typeof reply === "string") show(reply);
    } catch (err) {
      useApp.getState().pushToast(String(err), "bad", ERROR_MS);
    } finally {
      pendingCommand.current = false;
      setBusy(false);
    }
  }

  async function toggleMode() {
    const [v, mode] = settings!.tare_duration;
    setModeBusy(true);
    try {
      await sendSettings({ tare_duration: convertDuration(typedDuration.current ?? v, mode) });
    } finally {
      setModeBusy(false);
    }
  }

  function commitDuration(v: number | null, mode: DurationMode) {
    if (v === null) return false;
    const value = mode === "f" ? Math.round(v) : v;
    if (!(value > 0 && value <= (mode === "s" ? MAX_SECONDS : MAX_FRAMES))) return false;
    if (value === duration) return;
    typedDuration.current = value;
    return sendSettings({ tare_duration: [value, mode] });
  }

  function startOrCancel(mode: DurationMode) {
    if (running) void command("tare_cancel");
    else void command("tare_start", { mode, value: typedDuration.current ?? duration });
  }

  /** ENTER in the zone box: that zone's tare in the display unit; empty sets it back to the belt height. */
  function commitZone() {
    if (pendingCommand.current) return;
    if (!sel) {
      setZoneText("");
      return;
    }
    const txt = zoneText.trim();
    if (txt === "" ? !Number.isFinite(current) : txt === currentText) return;
    let mm: number | null = null;
    if (txt !== "") {
      const v = parseNumber(txt);
      if (v === null || Number.isNaN(v)) {
        show(`! '${txt}' is not a distance (${fmtIn(ZONE_MIN_MM, unit)}..${fmtIn(ZONE_MAX_MM, unit)} ${unit})`);
        setZoneText(currentText);
        return;
      }
      mm = fromDisplayLength(v, unit);
    }
    void command("tare_edit", { sensor: sel.sensor, zone: sel.zone, mm }).then(() =>
      setZoneText(latestZoneText.current),
    );
  }

  const noTare =
    `no tare for ${res}×${res}\nevery zone uses the belt height\n(${fmtIn(snap.h_mm, unit)} ${unit})\n\n` +
    "START TARE with the belt EMPTY";
  const live = snap.arrays.tare_live as Float32Array | undefined;

  /** What grid `s` shows: the running means during a test, else the tare (all unset while picking without one). */
  function gridValues(s: number): Float32Array | null {
    const own = (a: Float32Array | undefined) => a?.subarray(s * rr, (s + 1) * rr) ?? null;
    if (snap!.tare.test) {
      const means = snap!.tare.test.running_means_in_arrays ? own(live) : null;
      return means && means.some(Number.isFinite) ? means : null;
    }
    if (snap!.tare.exists) return own(tareDist);
    return sel?.sensor === s ? new Float32Array(rr).fill(Number.NaN) : null;
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2">
      <p className="whitespace-pre-wrap text-xs text-muted">{SUBTITLE}</p>
      <div
        className="grid min-h-0 flex-1 gap-2"
        style={{ gridTemplateColumns: `minmax(296px, 1.4fr) repeat(${snap.n}, minmax(0, 1fr))` }}
      >
        <div className="flex min-h-0 min-w-0 flex-col gap-2">
          {settings && (
            <>
              <div className="flex flex-col gap-1">
                <span className="whitespace-pre text-xs font-bold tracking-wide text-muted">
                  TARE TEST  ·  belt must be EMPTY
                </span>
                <div className="flex items-center gap-1">
                  <NumberField
                    aria-label="tare duration"
                    value={settings.tare_duration[0]}
                    format={g6}
                    onCommit={(v) => commitDuration(v, settings.tare_duration[1])}
                    className="w-16"
                  />
                  <Button className="w-20" disabled={modeBusy} onClick={() => void toggleMode()}>
                    {settings.tare_duration[1] === "s" ? "SECONDS" : "FRAMES"}
                  </Button>
                  <Button
                    variant={running ? "warn" : "primary"}
                    className="w-24"
                    disabled={busy}
                    onClick={() => startOrCancel(settings.tare_duration[1])}
                  >
                    {running ? "CANCEL" : "START TARE"}
                  </Button>
                  <Toggle
                    label="TARE"
                    on={snap.tare.on}
                    disabled={busy}
                    onChange={(on) => void command("tare_toggle", { on })}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <span className="whitespace-pre text-xs font-bold tracking-wide text-muted">
                  EDIT ONE ZONE  ·  click a cell, type, ENTER
                </span>
                <div className="flex items-center gap-1">
                  <Button className="w-24" title="clear the selection" onClick={() => setPick(null)}>
                    {sel ? `S${sel.sensor + 1}  R${Math.floor(sel.zone / res) + 1} C${(sel.zone % res) + 1}` : "no zone"}
                  </Button>
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label="zone distance"
                    value={zoneText}
                    onChange={(e) => setZoneText(e.target.value)}
                    onBlur={commitZone}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitZone();
                      if (e.key === "Escape") setZoneText(currentText);
                    }}
                    className={`${FIELD_CLASS} w-20`}
                  />
                  <Button disabled={busy} onClick={() => void command("tare_undo")}>UNDO</Button>
                  <Button disabled={busy} onClick={() => void command("tare_clear")}>CLEAR</Button>
                </div>
              </div>
            </>
          )}
          <section
            role="log"
            aria-label="tare log"
            className="flex min-h-0 flex-1 flex-col rounded-md border border-line bg-console p-2 text-console-ink"
          >
            <FitLines lines={lines} cols={LOG_COLS} className="flex items-end" />
          </section>
        </div>
        {Array.from({ length: snap.n }, (_, s) => {
          const [title, right] = snap.tare.per_sensor[s] ?? [`S${s + 1}`, ""];
          return (
            <TareGrid
              key={s}
              k={s + 1}
              title={title}
              right={right}
              res={res}
              values={gridValues(s)}
              message={running ? `waiting for ${res}×${res} frames…` : noTare}
              selected={sel?.sensor === s ? sel.zone : null}
              unit={unit}
              panel={panel}
              onPick={(zone) => setPick({ sensor: s, zone, res })}
            />
          );
        })}
      </div>
    </div>
  );
}
