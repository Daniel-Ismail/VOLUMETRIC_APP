// The tare: the test that measures the empty belt, taking the tare back or removing it, whether
// it is used, what each sensor has, and the last lines of its log.

import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { Waiting } from "../../components/Waiting";
import { useApp } from "../../state/store";
import { ConsoleLines } from "./ConsoleLines";
import { LAST_LINES, TareControls, TareSwitch } from "./TareControls";
import { useTareCommands } from "./useTareCommands";

export function TareCard({ className = "" }: { className?: string }) {
  const snap = useApp((s) => s.snapshot);
  const commands = useTareCommands();
  const { openSheet } = useApp.getState();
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
          <TareSwitch commands={commands} />
          <Button
            variant="quiet"
            title="The whole tare log"
            className="px-1! text-accent!"
            onClick={() => openSheet("tare-log")}
          >
            All lines
          </Button>
        </>
      }
    >
      {snap ? (
        <>
          <TareControls
            commands={commands}
            more={
              <Button
                variant="quiet"
                title="The tare of every sensor side by side"
                className="ml-auto px-[3px]! text-accent! focus-visible:-outline-offset-2"
                onClick={() => openSheet("tare-all")}
              >
                All sensors
              </Button>
            }
            beside={
              <ul>
                {snap.tare.per_sensor.map(([title, text], s) => {
                  // "S1  TARE 8×8" names the sensor itself.
                  const what = title.replace(/^S\d+\s+/, "");
                  return <li key={s} className="num text-xs">{`S${s + 1} · ${what} · ${text}`}</li>;
                })}
              </ul>
            }
          />
          <ConsoleLines
            label="tare log"
            lines={commands.lines.slice(-LAST_LINES)}
            className="h-24 shrink-0 grow text-xs"
          />
        </>
      ) : (
        <Waiting />
      )}
    </Card>
  );
}
