// The controls of the tare, for the card and for the sheet of all sensors: how long the test takes,
// the test with its progress, taking the tare back or removing it, and whether it is used.

import { useEffect, useRef, type ReactNode } from "react";
import type { Settings } from "../../backend/types";
import { Button } from "../../components/Button";
import { NumberField } from "../../components/NumberField";
import { Toggle } from "../../components/Toggle";
import { g6 } from "../../lib/format";
import { usePending } from "../../lib/usePending";
import { sendSettings } from "../../panels/sendSettings";
import { useApp } from "../../state/store";
import type { useTareCommands } from "./useTareCommands";

/** The board sends about this many frames a second: SECONDS ↔ FRAMES converts with it. */
const FRAMES_PER_S = 15;
/** Longest test in each mode. */
const MAX_SECONDS = 600;
const MAX_FRAMES = 10000;
/** The card and the sheet show this many lines of the log. */
export const LAST_LINES = 5;

type DurationMode = Settings["tare_duration"][1];
const MODES: readonly (readonly [DurationMode, string])[] = [["s", "SECONDS"], ["f", "FRAMES"]];

/** The duration in the other mode: frames at 15 a second, or seconds to a tenth. */
function convertDuration(value: number, mode: DurationMode): [number, DurationMode] {
  return mode === "s"
    ? [Math.max(1, Math.round(value * FRAMES_PER_S)), "f"]
    : [Math.max(0.5, Math.round((value / FRAMES_PER_S) * 10) / 10), "s"];
}

type Commands = ReturnType<typeof useTareCommands>;

/** Whether the tare is used. */
export function TareSwitch({ commands: { busy, run } }: { commands: Commands }) {
  const on = useApp((s) => s.snapshot?.tare.on);
  if (on === undefined) return null;
  return <Toggle label="TARE" on={on} disabled={busy} onChange={(next) => void run("tare_toggle", { on: next })} />;
}

export interface TareControlsProps {
  commands: Commands;
  /** What stands left of Undo and Clear. */
  beside: ReactNode;
  /** What stands at the right of the test's buttons. */
  more?: ReactNode;
}

/** The test's duration and buttons, its progress, and Undo and Clear. */
export function TareControls({ commands: { busy, run, clear }, beside, more }: TareControlsProps) {
  const test = useApp((s) => s.snapshot?.tare.test);
  const settings = useApp((s) => s.settings);
  /** A SECONDS / FRAMES change is on its way: the next click converts from the record that comes back. */
  const [pending, send] = usePending<"mode">();
  /** A duration typed and taken but not yet back from the engine: the test uses it. */
  const typed = useRef<number | null>(null);
  const duration = settings?.tare_duration[0];
  useEffect(() => {
    typed.current = null;
  }, [duration]);

  function commitDuration(v: number | null, waiting: boolean, mode: DurationMode) {
    if (v === null) return false;
    const value = mode === "f" ? Math.round(v) : v;
    if (!(value > 0 && value <= (mode === "s" ? MAX_SECONDS : MAX_FRAMES))) return false;
    if (value === duration && !waiting) return;
    typed.current = value;
    return sendSettings({ tare_duration: [value, mode] });
  }

  const [value, mode] = settings?.tare_duration ?? [];
  return (
    <>
      {value !== undefined && mode !== undefined && (
        <div className="flex flex-wrap items-center gap-1">
          <NumberField
            aria-label="tare duration"
            value={value}
            format={g6}
            onCommit={(v, waiting) => commitDuration(v, waiting, mode)}
            className="w-16"
          />
          {MODES.map(([m, label]) => (
            <Button
              key={m}
              pressed={m === mode}
              disabled={pending.has("mode")}
              onClick={() => {
                if (m === mode) return;
                void send("mode", () => sendSettings({ tare_duration: convertDuration(typed.current ?? value, mode) }));
              }}
            >
              {label}
            </Button>
          ))}
          {test ? (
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
          {more}
        </div>
      )}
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
        {beside}
        <div className="flex gap-1">
          <Button disabled={busy} onClick={() => void run("tare_undo")}>Undo</Button>
          <Button disabled={busy} onClick={clear}>Clear</Button>
        </div>
      </div>
    </>
  );
}
