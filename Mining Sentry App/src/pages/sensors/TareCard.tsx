// The tare: the test that measures the empty belt, taking the tare back or removing it, whether
// it is used, what each sensor has, and the last lines of its log.

import { useEffect, useRef } from "react";
import type { Settings } from "../../backend/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { NumberField } from "../../components/NumberField";
import { Toggle } from "../../components/Toggle";
import { g6 } from "../../lib/format";
import { usePending } from "../../lib/usePending";
import { sendSettings } from "../../panels/sendSettings";
import { useApp } from "../../state/store";
import { ConsoleLines } from "./ConsoleLines";
import { useTareCommands } from "./useTareCommands";
import { Waiting } from "../../components/Waiting";

/** The board sends about this many frames a second: SECONDS ↔ FRAMES converts with it. */
const FRAMES_PER_S = 15;
/** Longest test in each mode. */
const MAX_SECONDS = 600;
const MAX_FRAMES = 10000;
/** The card shows this many lines of the log. */
const CARD_LINES = 5;

type DurationMode = Settings["tare_duration"][1];
const MODES: readonly (readonly [DurationMode, string])[] = [["s", "SECONDS"], ["f", "FRAMES"]];

/** The duration in the other mode: frames at 15 a second, or seconds to a tenth. */
function convertDuration(value: number, mode: DurationMode): [number, DurationMode] {
  return mode === "s"
    ? [Math.max(1, Math.round(value * FRAMES_PER_S)), "f"]
    : [Math.max(0.5, Math.round((value / FRAMES_PER_S) * 10) / 10), "s"];
}

export function TareCard({ className = "" }: { className?: string }) {
  const snap = useApp((s) => s.snapshot);
  const settings = useApp((s) => s.settings);
  const { busy, lines, run, clear } = useTareCommands();
  /** A SECONDS / FRAMES change is on its way: the next click converts from the record that comes back. */
  const [pending, send] = usePending<"mode">();
  /** A duration typed and taken but not yet back from the engine: the test uses it. */
  const typed = useRef<number | null>(null);
  const duration = settings?.tare_duration[0];
  useEffect(() => {
    typed.current = null;
  }, [duration]);

  function commitDuration(v: number | null, mode: DurationMode) {
    if (v === null) return false;
    const value = mode === "f" ? Math.round(v) : v;
    if (!(value > 0 && value <= (mode === "s" ? MAX_SECONDS : MAX_FRAMES))) return false;
    if (value === duration) return;
    typed.current = value;
    return sendSettings({ tare_duration: [value, mode] });
  }

  function controls({ tare_duration: [value, mode] }: Settings, running: boolean) {
    return (
      <div className="flex flex-wrap items-center gap-1">
        <NumberField
          aria-label="tare duration"
          value={value}
          format={g6}
          onCommit={(v) => commitDuration(v, mode)}
          className="w-16"
        />
        {MODES.map(([m, label]) => (
          <Button
            key={m}
            aria-pressed={m === mode}
            disabled={pending.has("mode")}
            className={m === mode ? "border-accent/40! bg-accent-soft! text-accent!" : ""}
            onClick={() => {
              if (m === mode) return;
              void send("mode", () => sendSettings({ tare_duration: convertDuration(typed.current ?? value, mode) }));
            }}
          >
            {label}
          </Button>
        ))}
        {running ? (
          <Button variant="warn" disabled={busy} onClick={() => void run("tare_cancel")}>Cancel</Button>
        ) : (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => void run("tare_start", { mode, value: typed.current ?? value })}
          >
            Take tare
          </Button>
        )}
      </div>
    );
  }

  const test = snap?.tare.test;
  return (
    <Card
      id="tare"
      page="sensors"
      title="Tare"
      subtitle="belt must be EMPTY"
      className={`py-2 ${className}`}
      bodyClassName="overflow-auto gap-1!"
      actions={
        <>
          {snap && (
            <Toggle label="TARE" on={snap.tare.on} disabled={busy} onChange={(on) => void run("tare_toggle", { on })} />
          )}
          <Button
            variant="quiet"
            title="The whole tare log"
            className="px-1! text-accent!"
            onClick={() => useApp.getState().openSheet("tare-log")}
          >
            All lines
          </Button>
        </>
      }
    >
      {snap ? (
        <>
          {settings && controls(settings, Boolean(test))}
          {test && (
            <div className="flex h-4 items-center gap-2 text-xs text-muted">
              <div
                role="progressbar"
                aria-label="tare test"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(100 * test.progress)}
                className="h-2 flex-1 overflow-hidden rounded-full bg-line"
              >
                <div className="h-full bg-accent-strong" style={{ width: `${100 * test.progress}%` }} />
              </div>
              <span className="num">{test.text}</span>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-1">
            <ul>
              {snap.tare.per_sensor.map(([title, text], s) => {
                // "S1  TARE 8×8" names the sensor itself.
                const what = title.replace(/^S\d+\s+/, "");
                return <li key={s} className="num text-xs">{`S${s + 1} · ${what} · ${text}`}</li>;
              })}
            </ul>
            <div className="flex gap-1">
              <Button disabled={busy} onClick={() => void run("tare_undo")}>Undo</Button>
              <Button disabled={busy} onClick={clear}>Clear</Button>
            </div>
          </div>
          {/* The progress bar takes its room from the log, so the page keeps its height. */}
          <ConsoleLines
            label="tare log"
            lines={lines.slice(-CARD_LINES)}
            className={`shrink-0 grow text-xs ${test ? "h-19" : "h-24"}`}
          />
        </>
      ) : (
        <Waiting />
      )}
    </Card>
  );
}
