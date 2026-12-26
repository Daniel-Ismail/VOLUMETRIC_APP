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

export function TareAllSheet() {
  return (
    <Sheet id="tare-all" title="Tare" width={720}>
      <TareAll />
    </Sheet>
  );
}

function TareAll() {
  const snap = useApp((s) => s.snapshot);
  const commands = useTareCommands();
  const editor = useTareEditor(commands);
  if (!snap) return <Waiting />;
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
            <ZoneBox editor={editor} />
            <span className="text-xs text-muted">{editor.unit}</span>
            <Button variant="primary" disabled={commands.busy} onClick={editor.commit}>Apply</Button>
          </>
        )}
      </div>
      <div className="grid auto-rows-[272px] grid-cols-[repeat(auto-fit,minmax(208px,1fr))] gap-2">
        {snap.sensors.map((_, k) => (
          <SensorTareGrid key={k} editor={editor} snap={snap} k={k} />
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
        <ConsoleLines label="tare log" lines={commands.lines.slice(-LAST_LINES)} className="h-28 shrink-0 text-xs" />
      </div>
    </div>
  );
}
