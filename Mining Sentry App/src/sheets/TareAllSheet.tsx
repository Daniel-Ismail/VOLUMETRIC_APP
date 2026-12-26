// The tare of every sensor side by side: the test that measures the empty belt, each zone to be
// edited, and the last lines of the log.

import { Button } from "../components/Button";
import { Waiting } from "../components/Waiting";
import { ConsoleLines } from "../pages/sensors/ConsoleLines";
import { SensorTareGrid, TARE_SUBTITLE, ZoneBox } from "../pages/sensors/TareEditing";
import { LAST_LINES, TareControls, TareSwitch } from "../pages/sensors/TareControls";
import { useTareCommands } from "../pages/sensors/useTareCommands";
import { useTareEditor } from "../pages/sensors/useTareEditor";
import { Sheet } from "../shell/Sheet";
import { useApp } from "../state/store";

const WIDTH = 720;
/** What the sheet's edge and padding leave of its width, the gap between two grids and the least width of one (px). */
const ROOM = WIDTH - 34;
const GAP = 8;
const GRID_MIN = 208;

const columnsFor = (n: number) => Math.min(n, Math.floor((ROOM + GAP) / (GRID_MIN + GAP)));

/** The width of a cell of `res` × `res` in one of `columns` grids: its border and the lines between cells taken off (px). */
function cellWidth(columns: number, res: number): number {
  return ((ROOM - (columns - 1) * GAP) / columns - 3 - res) / res;
}

export function TareAllSheet() {
  return (
    <Sheet id="tare-all" title="Tare" width={WIDTH}>
      <TareAll />
    </Sheet>
  );
}

function TareAll() {
  const snap = useApp((s) => s.snapshot);
  const commands = useTareCommands();
  const editor = useTareEditor(commands);
  if (!snap) return <Waiting />;
  const columns = columnsFor(snap.n);
  return (
    <div className="flex flex-col gap-3 p-2">
      <p className="whitespace-pre-wrap text-xs text-muted">{TARE_SUBTITLE}</p>
      <div className="flex flex-col gap-1">
        <TareControls commands={commands} beside={<TareSwitch commands={commands} />} />
      </div>
      <div className="flex min-h-8 items-center gap-1">
        {editor.pickedName === null ? (
          <span className="text-xs text-muted">Click a zone to edit its distance.</span>
        ) : (
          <>
            <ZoneBox editor={editor} focusOnPick />
            <span className="text-xs text-muted">{editor.unit}</span>
            <Button variant="primary" disabled={commands.busy} onClick={editor.commit}>Apply</Button>
          </>
        )}
      </div>
      {/* The rows leave each of 8 zones, a button, at least 32 px. */}
      <div
        className="grid auto-rows-[294px]"
        style={{ gap: GAP, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      >
        {snap.sensors.map((_, k) => (
          <SensorTareGrid key={k} editor={editor} snap={snap} k={k} cellWidth={cellWidth(columns, snap.res)} />
        ))}
      </div>
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold tracking-wide text-muted">Log</span>
          <Button
            variant="quiet"
            title="The whole tare log"
            className="px-1! text-accent!"
            onClick={() => useApp.getState().openSheet("tare-log")}
          >
            All lines
          </Button>
        </div>
        <ConsoleLines label="tare log" lines={commands.lines.slice(-LAST_LINES)} className="h-26 shrink-0 text-xs" />
      </div>
    </div>
  );
}
