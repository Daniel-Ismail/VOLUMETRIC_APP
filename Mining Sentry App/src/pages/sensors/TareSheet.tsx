// The sheets of the tare: one sensor's tare zone by zone, to be edited, and the whole log.

import { Button } from "../../components/Button";
import { Waiting } from "../../components/Waiting";
import { Sheet } from "../../shell/Sheet";
import { useApp } from "../../state/store";
import { ConsoleLines } from "./ConsoleLines";
import { SensorTareGrid, TARE_SUBTITLE, ZoneBox } from "./TareEditing";
import { useTareCommands } from "./useTareCommands";
import { useTareEditor } from "./useTareEditor";

const NONE: string[] = [];

/** The tare of sensor `k` (0-based), zone by zone. */
export function TareSheet({ k }: { k: number }) {
  return (
    <Sheet id={`tare-${k + 1}`} title={`Tare · Sensor ${k + 1}`}>
      <TareEditor k={k} />
    </Sheet>
  );
}

function TareEditor({ k }: { k: number }) {
  const snap = useApp((s) => s.snapshot);
  const commands = useTareCommands();
  const editor = useTareEditor(commands);
  if (!snap) return <Waiting />;
  const { busy, lines, run, clear } = commands;
  return (
    <div className="flex h-full flex-col gap-2 p-2">
      <p className="whitespace-pre-wrap text-xs text-muted">{TARE_SUBTITLE}</p>
      <div className="flex flex-col gap-1">
        <span className="whitespace-pre text-xs font-semibold tracking-wide text-muted">
          EDIT ONE ZONE  ·  click a cell, type, ENTER
        </span>
        <div className="flex items-center gap-1">
          <ZoneBox editor={editor} commitOnBlur />
          <Button disabled={busy} onClick={() => void run("tare_undo")}>Undo</Button>
          <Button disabled={busy} onClick={clear}>Clear</Button>
        </div>
      </div>
      <div className="grid min-h-72 flex-1">
        <SensorTareGrid editor={editor} snap={snap} k={k} />
      </div>
      <ConsoleLines label="tare log" lines={lines} className="h-24 shrink-0 text-xs" />
    </div>
  );
}

/** Every line of the tare log. */
export function TareLogSheet() {
  return (
    <Sheet id="tare-log" title="Tare log">
      <TareLog />
    </Sheet>
  );
}

function TareLog() {
  const lines = useApp((s) => s.snapshot?.tare.log ?? NONE);
  return <ConsoleLines label="tare log" lines={lines} className="h-full text-sm" />;
}
